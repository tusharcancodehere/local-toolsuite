import React, { useEffect, useRef, useState } from 'react';
import {
  Bold, Italic, Underline, List, ListOrdered, AlignLeft, AlignCenter, AlignRight,
  Save, Plus, Trash2, Download, Printer, Undo2, Redo2, Heading2, Quote
} from 'lucide-react';
import { listDocuments, createDocument, updateDocument, deleteDocument } from '../api.js';

export default function DocsEditor({ notify }) {
  const [docs, setDocs] = useState([]);
  const [activeId, setActiveId] = useState(null);
  const [title, setTitle] = useState('Untitled Document');
  const [saving, setSaving] = useState(false);
  const editorRef = useRef(null);

  async function refresh(selectId) {
    try {
      const items = await listDocuments('doc');
      setDocs(items);
      const targetId = selectId !== undefined ? selectId : activeId;
      const target = items.find((d) => d._id === targetId) || items[0];
      if (target) {
        setActiveId(target._id);
        setTitle(target.title);
        if (editorRef.current) editorRef.current.innerHTML = target.content || '';
      } else {
        setActiveId(null);
        setTitle('Untitled Document');
        if (editorRef.current) editorRef.current.innerHTML = '';
      }
    } catch {
      notify('Backend API unavailable — changes work locally in session.');
    }
  }

  useEffect(() => {
    refresh();
  }, []);

  function exec(cmd, value = null) {
    editorRef.current?.focus();
    document.execCommand(cmd, false, value);
  }

  async function handleNew() {
    try {
      const created = await createDocument({
        title: 'Untitled Document',
        type: 'doc',
        content: '<p>Start writing here...</p>',
      });
      await refresh(created._id);
      notify('Created new document.');
    } catch (err) {
      notify('Create failed: ' + err.message);
    }
  }

  async function handleSave() {
    const content = editorRef.current?.innerHTML || '';
    setSaving(true);
    try {
      let savedId = activeId;
      if (activeId) {
        await updateDocument(activeId, { title, content });
      } else {
        const created = await createDocument({ title, type: 'doc', content });
        savedId = created._id;
        setActiveId(savedId);
      }
      await refresh(savedId);
      notify('Document saved!');
    } catch (err) {
      notify('Save failed: ' + err.message);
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
      notify('Document deleted.');
    } catch (err) {
      notify('Delete failed: ' + err.message);
    }
  }

  function exportFile(ext) {
    const html = editorRef.current?.innerHTML || '';
    const content =
      ext === 'txt'
        ? editorRef.current?.innerText || ''
        : `<!doctype html><html><head><meta charset="utf-8"><title>${title}</title></head><body>${html}</body></html>`;
    const mime =
      ext === 'doc' ? 'application/msword' : ext === 'html' ? 'text/html' : 'text/plain';
    const blob = new Blob([content], { type: mime });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${(title || 'document').replace(/[^a-z0-9-_ ]/gi, '_')}.${ext}`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }

  return (
    <div>
      <div className="page-header no-print">
        <div>
          <h1 className="page-title">Docs Editor</h1>
          <p className="page-desc">
            Offline Word-style rich text editor saved to your local PostgreSQL database.
          </p>
        </div>
        <div className="row">
          <button className="btn" onClick={() => exportFile('doc')}>
            <Download size={14} /> .DOC
          </button>
          <button className="btn" onClick={() => exportFile('html')}>
            <Download size={14} /> .HTML
          </button>
          <button className="btn" onClick={() => window.print()}>
            <Printer size={14} /> Print / PDF
          </button>
          <button className="btn btn-primary" disabled={saving} onClick={handleSave}>
            <Save size={14} /> {saving ? 'Saving…' : 'Save'}
          </button>
        </div>
      </div>

      <div className="doc-layout">
        <div className="card no-print" style={{ padding: 12 }}>
          <button className="btn btn-primary" style={{ width: '100%', marginBottom: 10 }} onClick={handleNew}>
            <Plus size={15} /> New Doc
          </button>
          <div className="doc-list">
            {docs.map((d) => (
              <div
                key={d._id}
                className={`doc-item ${activeId === d._id ? 'active' : ''}`}
                onClick={() => {
                  setActiveId(d._id);
                  setTitle(d.title);
                  if (editorRef.current) editorRef.current.innerHTML = d.content || '';
                }}
              >
                <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                  {d.title}
                </span>
                <Trash2
                  size={13}
                  style={{ opacity: 0.6, flexShrink: 0 }}
                  onClick={(e) => handleDelete(d._id, e)}
                />
              </div>
            ))}
          </div>
        </div>

        <div className="card" style={{ padding: 0, overflow: 'hidden' }}>
          <div style={{ padding: '12px 16px', borderBottom: '1px solid var(--border)' }} className="no-print">
            <input
              className="input"
              style={{ fontWeight: 700, fontSize: 16, border: 0, padding: 0 }}
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              placeholder="Document title"
            />
          </div>
          <div className="editor-toolbar no-print">
            <button className="btn btn-sm" onClick={() => exec('undo')} title="Undo"><Undo2 size={14} /></button>
            <button className="btn btn-sm" onClick={() => exec('redo')} title="Redo"><Redo2 size={14} /></button>
            <button className="btn btn-sm" onClick={() => exec('bold')} title="Bold"><Bold size={14} /></button>
            <button className="btn btn-sm" onClick={() => exec('italic')} title="Italic"><Italic size={14} /></button>
            <button className="btn btn-sm" onClick={() => exec('underline')} title="Underline"><Underline size={14} /></button>
            <button className="btn btn-sm" onClick={() => exec('formatBlock', 'h2')} title="Heading"><Heading2 size={14} /></button>
            <button className="btn btn-sm" onClick={() => exec('formatBlock', 'blockquote')} title="Quote"><Quote size={14} /></button>
            <button className="btn btn-sm" onClick={() => exec('insertUnorderedList')} title="Bullet List"><List size={14} /></button>
            <button className="btn btn-sm" onClick={() => exec('insertOrderedList')} title="Numbered List"><ListOrdered size={14} /></button>
            <button className="btn btn-sm" onClick={() => exec('justifyLeft')} title="Align Left"><AlignLeft size={14} /></button>
            <button className="btn btn-sm" onClick={() => exec('justifyCenter')} title="Center"><AlignCenter size={14} /></button>
            <button className="btn btn-sm" onClick={() => exec('justifyRight')} title="Align Right"><AlignRight size={14} /></button>
          </div>
          <div
            ref={editorRef}
            className="editor-canvas"
            contentEditable
            suppressContentEditableWarning
          />
        </div>
      </div>
    </div>
  );
}
