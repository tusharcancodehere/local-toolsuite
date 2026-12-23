import React, { useEffect, useState } from 'react';
import { Save, Plus, Download, Upload, Trash2 } from 'lucide-react';
import { listDocuments, createDocument, updateDocument, deleteDocument } from '../api.js';

function colLabel(idx) {
  return String.fromCharCode(65 + idx);
}

function makeEmptyRows(r = 12, c = 6) {
  return Array.from({ length: r }, () => Array.from({ length: c }, () => ''));
}

function refToCoords(ref) {
  const m = /^([A-Z]+)(\d+)$/i.exec(ref.trim());
  if (!m) return null;
  const col = m[1].toUpperCase().charCodeAt(0) - 65;
  const row = parseInt(m[2], 10) - 1;
  return { row, col };
}

function evalFormula(raw, rows, depth = 0) {
  if (typeof raw !== 'string' || !raw.startsWith('=') || depth > 8) return raw;
  const expr = raw.slice(1).trim();

  const fnMatch = /^(SUM|AVG|AVERAGE|MIN|MAX|COUNT)\(([A-Z]+\d+):([A-Z]+\d+)\)$/i.exec(expr);
  if (fnMatch) {
    const fn = fnMatch[1].toUpperCase();
    const start = refToCoords(fnMatch[2]);
    const end = refToCoords(fnMatch[3]);
    if (!start || !end) return '#REF!';
    const nums = [];
    for (let r = Math.min(start.row, end.row); r <= Math.max(start.row, end.row); r++) {
      for (let c = Math.min(start.col, end.col); c <= Math.max(start.col, end.col); c++) {
        const val = rows[r]?.[c];
        const evaluated = evalFormula(String(val ?? ''), rows, depth + 1);
        const n = parseFloat(evaluated);
        if (!isNaN(n)) nums.push(n);
      }
    }
    if (fn === 'COUNT') return nums.length;
    if (nums.length === 0) return 0;
    if (fn === 'SUM') return Math.round(nums.reduce((a, b) => a + b, 0) * 1000) / 1000;
    if (fn === 'AVG' || fn === 'AVERAGE')
      return Math.round((nums.reduce((a, b) => a + b, 0) / nums.length) * 1000) / 1000;
    if (fn === 'MIN') return Math.min(...nums);
    if (fn === 'MAX') return Math.max(...nums);
  }

  // Simple arithmetic with cell references (e.g. =B2-C2 or =A1*2)
  const replaced = expr.replace(/[A-Z]+\d+/gi, (ref) => {
    const coords = refToCoords(ref);
    if (!coords) return '0';
    const v = evalFormula(String(rows[coords.row]?.[coords.col] ?? ''), rows, depth + 1);
    const n = parseFloat(v);
    return isNaN(n) ? '0' : String(n);
  });
  if (!/^[0-9+\-*/().\s]+$/.test(replaced)) return '#ERR';
  try {
    // eslint-disable-next-line no-new-func
    const res = Function(`"use strict"; return (${replaced})`)();
    return Number.isFinite(res) ? Math.round(res * 1000) / 1000 : '#ERR';
  } catch {
    return '#ERR';
  }
}

export default function SheetsEditor({ notify }) {
  const [sheets, setSheets] = useState([]);
  const [activeId, setActiveId] = useState(null);
  const [title, setTitle] = useState('Untitled Sheet');
  const [rows, setRows] = useState(makeEmptyRows(10, 6));
  const [selected, setSelected] = useState({ r: 0, c: 0 });
  const [saving, setSaving] = useState(false);

  async function refresh(selectId) {
    try {
      const items = await listDocuments('sheet');
      setSheets(items);
      const targetId = selectId !== undefined ? selectId : activeId;
      const target = items.find((s) => s._id === targetId) || items[0];
      if (target) {
        setActiveId(target._id);
        setTitle(target.title);
        setRows(target.content?.rows?.length ? target.content.rows : makeEmptyRows(10, 6));
      } else {
        setActiveId(null);
        setTitle('Untitled Sheet');
        setRows(makeEmptyRows(10, 6));
        setSelected({ r: 0, c: 0 });
      }
    } catch {
      notify('Backend API unavailable — spreadsheet works locally in session.');
    }
  }

  useEffect(() => {
    refresh();
  }, []);

  function setCell(r, c, value) {
    setRows((prev) => prev.map((row, ri) => (ri === r ? row.map((v, ci) => (ci === c ? value : v)) : row)));
  }

  async function handleNew() {
    const newRows = makeEmptyRows(10, 6);
    newRows[0] = ['Item', 'Qty', 'Price', 'Total', '', ''];
    try {
      const created = await createDocument({
        title: 'Untitled Sheet',
        type: 'sheet',
        content: { rows: newRows },
      });
      await refresh(created._id);
      notify('Created new spreadsheet.');
    } catch (err) {
      notify('Create failed: ' + err.message);
    }
  }

  async function handleSave() {
    setSaving(true);
    try {
      let savedId = activeId;
      if (activeId) {
        await updateDocument(activeId, { title, content: { rows } });
      } else {
        const created = await createDocument({ title, type: 'sheet', content: { rows } });
        savedId = created._id;
        setActiveId(savedId);
      }
      await refresh(savedId);
      notify('Spreadsheet saved!');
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
      notify('Spreadsheet deleted.');
    } catch (err) {
      notify('Delete failed: ' + err.message);
    }
  }

  function exportCsv() {
    const csv = rows
      .map((row) =>
        row
          .map((cell) => {
            const val = String(evalFormula(String(cell ?? ''), rows));
            return `"${val.replace(/"/g, '""')}"`;
          })
          .join(',')
      )
      .join('\n');
    const blob = new Blob([csv], { type: 'text/csv' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${(title || 'sheet').replace(/[^a-z0-9-_ ]/gi, '_')}.csv`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }

  function importCsv(e) {
    const f = e.target.files?.[0];
    if (!f) return;
    const reader = new FileReader();
    reader.onload = () => {
      const lines = String(reader.result || '').split(/\r?\n/).filter(Boolean);
      const parsed = lines.map((line) => line.split(',').map((c) => c.replace(/^"|"$/g, '')));
      if (parsed.length) setRows(parsed);
      notify(`Imported ${parsed.length} row(s) from CSV.`);
    };
    reader.readAsText(f);
  }

  const cols = rows[0]?.length || 6;
  const activeValue = rows[selected.r]?.[selected.c] ?? '';

  return (
    <div>
      <div className="page-header">
        <div>
          <h1 className="page-title">Sheets Editor</h1>
          <p className="page-desc">
            Online Excel-style grid supporting <code>=SUM()</code>, <code>=AVG()</code>, <code>=MIN()</code>, <code>=MAX()</code>, <code>=COUNT()</code> &amp; math formulas.
          </p>
        </div>
        <div className="row">
          <label className="btn">
            <Upload size={14} /> Import CSV
            <input type="file" accept=".csv,text/csv" hidden onChange={importCsv} />
          </label>
          <button className="btn" onClick={exportCsv}>
            <Download size={14} /> Export CSV
          </button>
          <button className="btn btn-primary" disabled={saving} onClick={handleSave}>
            <Save size={14} /> {saving ? 'Saving…' : 'Save'}
          </button>
        </div>
      </div>

      <div className="doc-layout">
        <div className="card" style={{ padding: 12 }}>
          <button className="btn btn-primary" style={{ width: '100%', marginBottom: 10 }} onClick={handleNew}>
            <Plus size={15} /> New Sheet
          </button>
          <div className="doc-list">
            {sheets.map((s) => (
              <div
                key={s._id}
                className={`doc-item ${activeId === s._id ? 'active' : ''}`}
                onClick={() => {
                  setActiveId(s._id);
                  setTitle(s.title);
                  setRows(s.content?.rows || makeEmptyRows(10, 6));
                }}
              >
                <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                  {s.title}
                </span>
                <Trash2 size={13} style={{ opacity: 0.6 }} onClick={(e) => handleDelete(s._id, e)} />
              </div>
            ))}
          </div>
        </div>

        <div className="card">
          <div className="row" style={{ marginBottom: 10, justifyContent: 'space-between' }}>
            <input
              className="input"
              style={{ maxWidth: 280, fontWeight: 700 }}
              value={title}
              onChange={(e) => setTitle(e.target.value)}
            />
            <div className="row">
              <button
                className="btn btn-sm"
                onClick={() => setRows((prev) => [...prev, Array.from({ length: cols }, () => '')])}
              >
                + Row
              </button>
              <button
                className="btn btn-sm"
                onClick={() => setRows((prev) => prev.map((r) => [...r, '']))}
              >
                + Column
              </button>
            </div>
          </div>

          <div className="row" style={{ marginBottom: 10 }}>
            <span className="badge mono">
              {colLabel(selected.c)}
              {selected.r + 1}
            </span>
            <input
              className="input mono"
              placeholder="Enter value or formula (e.g. =SUM(B2:B5))"
              value={activeValue}
              onChange={(e) => setCell(selected.r, selected.c, e.target.value)}
            />
          </div>

          <div className="sheet-wrap">
            <table className="sheet-table">
              <thead>
                <tr>
                  <th style={{ width: 44 }}>#</th>
                  {Array.from({ length: cols }, (_, ci) => (
                    <th key={ci}>{colLabel(ci)}</th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {rows.map((row, ri) => (
                  <tr key={ri}>
                    <td className="row-hdr">{ri + 1}</td>
                    {row.map((cell, ci) => {
                      const isFocused = selected.r === ri && selected.c === ci;
                      const display = isFocused ? cell : String(evalFormula(String(cell ?? ''), rows));
                      return (
                        <td key={ci}>
                          <input
                            className="sheet-cell-input"
                            value={display}
                            onFocus={() => setSelected({ r: ri, c: ci })}
                            onChange={(e) => setCell(ri, ci, e.target.value)}
                          />
                        </td>
                      );
                    })}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      </div>
    </div>
  );
}
