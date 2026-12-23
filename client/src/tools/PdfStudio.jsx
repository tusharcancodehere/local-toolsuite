import React, { useState } from 'react';
import { PDFDocument, rgb, degrees, StandardFonts } from 'pdf-lib';
import { FileUp, Download, Layers, Scissors, RotateCw, Stamp, Hash, Image as ImageIcon, Trash2 } from 'lucide-react';

function downloadBytes(bytes, filename, mime = 'application/pdf') {
  const blob = new Blob([bytes], { type: mime });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function stampLocalMetadata(doc) {
  doc.setProducer('ToolSuite Local');
  doc.setCreator('ToolSuite Local');
}

function parsePageRanges(spec, maxPages) {
  const pages = new Set();
  const parts = spec.split(',').map((s) => s.trim()).filter(Boolean);
  for (const part of parts) {
    if (part.includes('-')) {
      const [a, b] = part.split('-').map((n) => parseInt(n.trim(), 10));
      if (!isNaN(a) && !isNaN(b)) {
        const start = Math.max(1, Math.min(a, b));
        const end = Math.min(maxPages, Math.max(a, b));
        for (let i = start; i <= end; i++) pages.add(i - 1);
      }
    } else {
      const n = parseInt(part, 10);
      if (!isNaN(n) && n >= 1 && n <= maxPages) pages.add(n - 1);
    }
  }
  return Array.from(pages).sort((a, b) => a - b);
}

export default function PdfStudio({ notify }) {
  const [tab, setTab] = useState('merge');
  const [files, setFiles] = useState([]);
  const [singleFile, setSingleFile] = useState(null);
  const [pageCount, setPageCount] = useState(0);
  const [rangeSpec, setRangeSpec] = useState('1');
  const [rotateDeg, setRotateDeg] = useState(90);
  const [watermarkText, setWatermarkText] = useState('CONFIDENTIAL');
  const [watermarkOpacity, setWatermarkOpacity] = useState(0.25);
  const [busy, setBusy] = useState(false);

  const tabs = [
    { id: 'merge', label: 'Merge PDF', icon: Layers },
    { id: 'split', label: 'Extract / Split', icon: Scissors },
    { id: 'remove', label: 'Remove Pages', icon: Trash2 },
    { id: 'rotate', label: 'Rotate PDF', icon: RotateCw },
    { id: 'watermark', label: 'Watermark', icon: Stamp },
    { id: 'numbers', label: 'Page Numbers', icon: Hash },
    { id: 'img2pdf', label: 'Images → PDF', icon: ImageIcon },
  ];

  async function onPickSingle(e) {
    const f = e.target.files?.[0];
    if (!f) return;
    setSingleFile(f);
    try {
      const buf = await f.arrayBuffer();
      const doc = await PDFDocument.load(buf, { ignoreEncryption: true });
      setPageCount(doc.getPageCount());
      setRangeSpec(`1-${doc.getPageCount()}`);
    } catch (err) {
      notify('Could not read PDF: ' + err.message);
    }
  }

  async function handleMerge() {
    if (files.length < 2) return notify('Select at least 2 PDF files to merge.');
    setBusy(true);
    try {
      const merged = await PDFDocument.create();
      for (const f of files) {
        const src = await PDFDocument.load(await f.arrayBuffer(), { ignoreEncryption: true });
        const copied = await merged.copyPages(src, src.getPageIndices());
        copied.forEach((p) => merged.addPage(p));
      }
      stampLocalMetadata(merged);
      downloadBytes(await merged.save(), 'merged.pdf');
      notify(`Merged ${files.length} PDFs successfully!`);
    } catch (err) {
      notify('Merge failed: ' + err.message);
    } finally {
      setBusy(false);
    }
  }

  async function handleExtractOrRemove(isRemove) {
    if (!singleFile) return notify('Please select a PDF first.');
    setBusy(true);
    try {
      const src = await PDFDocument.load(await singleFile.arrayBuffer(), { ignoreEncryption: true });
      const total = src.getPageCount();
      const selected = parsePageRanges(rangeSpec, total);
      const keep = isRemove
        ? src.getPageIndices().filter((idx) => !selected.includes(idx))
        : selected;
      if (keep.length === 0) return notify('No pages left after selection.');
      const out = await PDFDocument.create();
      const copied = await out.copyPages(src, keep);
      copied.forEach((p) => out.addPage(p));
      stampLocalMetadata(out);
      downloadBytes(await out.save(), isRemove ? 'removed-pages.pdf' : 'extracted-pages.pdf');
      notify(`Saved ${keep.length} page(s)!`);
    } catch (err) {
      notify('Operation failed: ' + err.message);
    } finally {
      setBusy(false);
    }
  }

  async function handleRotate() {
    if (!singleFile) return notify('Please select a PDF first.');
    setBusy(true);
    try {
      const doc = await PDFDocument.load(await singleFile.arrayBuffer(), { ignoreEncryption: true });
      doc.getPages().forEach((p) => {
        const current = p.getRotation().angle;
        p.setRotation(degrees((current + Number(rotateDeg)) % 360));
      });
      stampLocalMetadata(doc);
      downloadBytes(await doc.save(), 'rotated.pdf');
      notify(`Rotated all pages by ${rotateDeg}°`);
    } catch (err) {
      notify('Rotate failed: ' + err.message);
    } finally {
      setBusy(false);
    }
  }

  async function handleWatermark() {
    if (!singleFile) return notify('Please select a PDF first.');
    if (!watermarkText.trim()) return notify('Enter watermark text.');
    setBusy(true);
    try {
      const doc = await PDFDocument.load(await singleFile.arrayBuffer(), { ignoreEncryption: true });
      const font = await doc.embedFont(StandardFonts.HelveticaBold);
      doc.getPages().forEach((p) => {
        const { width, height } = p.getSize();
        const size = Math.max(24, Math.min(width, height) / 10);
        p.drawText(watermarkText, {
          x: width * 0.16,
          y: height * 0.35,
          size,
          font,
          color: rgb(0.5, 0.5, 0.55),
          opacity: Number(watermarkOpacity),
          rotate: degrees(35),
        });
      });
      stampLocalMetadata(doc);
      downloadBytes(await doc.save(), 'watermarked.pdf');
      notify('Watermark added!');
    } catch (err) {
      notify('Watermark failed: ' + err.message);
    } finally {
      setBusy(false);
    }
  }

  async function handlePageNumbers() {
    if (!singleFile) return notify('Please select a PDF first.');
    setBusy(true);
    try {
      const doc = await PDFDocument.load(await singleFile.arrayBuffer(), { ignoreEncryption: true });
      const font = await doc.embedFont(StandardFonts.Helvetica);
      const pages = doc.getPages();
      pages.forEach((p, idx) => {
        const { width } = p.getSize();
        const label = `${idx + 1} / ${pages.length}`;
        const textWidth = font.widthOfTextAtSize(label, 11);
        p.drawText(label, {
          x: (width - textWidth) / 2,
          y: 22,
          size: 11,
          font,
          color: rgb(0.3, 0.32, 0.38),
        });
      });
      stampLocalMetadata(doc);
      downloadBytes(await doc.save(), 'numbered.pdf');
      notify('Page numbers added!');
    } catch (err) {
      notify('Failed: ' + err.message);
    } finally {
      setBusy(false);
    }
  }

  async function handleImagesToPdf() {
    if (files.length === 0) return notify('Select one or more JPG/PNG images.');
    setBusy(true);
    try {
      const doc = await PDFDocument.create();
      for (const f of files) {
        const bytes = await f.arrayBuffer();
        const img = f.type === 'image/png' ? await doc.embedPng(bytes) : await doc.embedJpg(bytes);
        const page = doc.addPage([img.width, img.height]);
        page.drawImage(img, { x: 0, y: 0, width: img.width, height: img.height });
      }
      stampLocalMetadata(doc);
      downloadBytes(await doc.save(), 'images.pdf');
      notify(`Converted ${files.length} image(s) to PDF!`);
    } catch (err) {
      notify('Conversion failed (use JPG or PNG): ' + err.message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <div>
      <div className="page-header">
        <div>
          <h1 className="page-title">PDF Studio</h1>
          <p className="page-desc">
            iLovePDF-style tools running 100% in your browser via <code>pdf-lib</code> — zero uploads, zero API keys.
          </p>
        </div>
        <span className="badge">Client-Side Private</span>
      </div>

      <div className="tabs">
        {tabs.map((t) => {
          const Icon = t.icon;
          return (
            <button
              key={t.id}
              className={`tab ${tab === t.id ? 'active' : ''}`}
              onClick={() => {
                setTab(t.id);
                setFiles([]);
                setSingleFile(null);
                setPageCount(0);
              }}
            >
              <span className="row" style={{ gap: 6 }}>
                <Icon size={14} /> {t.label}
              </span>
            </button>
          );
        })}
      </div>

      <div className="card">
        {(tab === 'merge' || tab === 'img2pdf') && (
          <>
            <label className="dropzone" style={{ display: 'block' }}>
              <FileUp size={28} style={{ color: 'var(--primary)', marginBottom: 8 }} />
              <div style={{ fontWeight: 600 }}>
                {tab === 'merge' ? 'Choose 2 or more PDF files' : 'Choose JPG / PNG images'}
              </div>
              <div style={{ fontSize: 12.5, color: 'var(--text-muted)', marginTop: 4 }}>
                Files are processed locally inside your browser
              </div>
              <input
                type="file"
                hidden
                multiple
                accept={tab === 'merge' ? 'application/pdf' : 'image/jpeg,image/png'}
                onChange={(e) => setFiles(Array.from(e.target.files || []))}
              />
            </label>

            {files.length > 0 && (
              <div style={{ marginTop: 14 }}>
                <div style={{ fontSize: 13, fontWeight: 600, marginBottom: 8 }}>
                  Selected ({files.length}):
                </div>
                {files.map((f, i) => (
                  <div
                    key={i}
                    className="row"
                    style={{
                      justifyContent: 'space-between',
                      padding: '6px 10px',
                      background: 'var(--surface-2)',
                      borderRadius: 6,
                      marginBottom: 6,
                      fontSize: 13,
                    }}
                  >
                    <span>{f.name}</span>
                    <button
                      className="btn btn-sm btn-danger"
                      onClick={() => setFiles(files.filter((_, idx) => idx !== i))}
                    >
                      Remove
                    </button>
                  </div>
                ))}
              </div>
            )}

            <div className="row" style={{ marginTop: 16 }}>
              <button
                className="btn btn-primary"
                disabled={busy}
                onClick={tab === 'merge' ? handleMerge : handleImagesToPdf}
              >
                <Download size={15} />{' '}
                {busy ? 'Processing…' : tab === 'merge' ? 'Merge & Download PDF' : 'Create & Download PDF'}
              </button>
            </div>
          </>
        )}

        {['split', 'remove', 'rotate', 'watermark', 'numbers'].includes(tab) && (
          <>
            <label className="dropzone" style={{ display: 'block' }}>
              <FileUp size={28} style={{ color: 'var(--primary)', marginBottom: 8 }} />
              <div style={{ fontWeight: 600 }}>
                {singleFile ? `${singleFile.name} (${pageCount} pages)` : 'Choose a PDF file'}
              </div>
              <div style={{ fontSize: 12.5, color: 'var(--text-muted)', marginTop: 4 }}>
                Click to browse from your computer
              </div>
              <input type="file" hidden accept="application/pdf" onChange={onPickSingle} />
            </label>

            {(tab === 'split' || tab === 'remove') && (
              <div style={{ marginTop: 16, maxWidth: 380 }}>
                <label style={{ fontSize: 13, fontWeight: 600, display: 'block', marginBottom: 6 }}>
                  {tab === 'split' ? 'Pages to extract (e.g. 1-3, 5)' : 'Pages to remove (e.g. 2, 4-5)'}
                </label>
                <input
                  className="input"
                  value={rangeSpec}
                  onChange={(e) => setRangeSpec(e.target.value)}
                  placeholder="1-3, 5"
                />
              </div>
            )}

            {tab === 'rotate' && (
              <div style={{ marginTop: 16, maxWidth: 260 }}>
                <label style={{ fontSize: 13, fontWeight: 600, display: 'block', marginBottom: 6 }}>
                  Rotation Angle
                </label>
                <select className="select" value={rotateDeg} onChange={(e) => setRotateDeg(e.target.value)}>
                  <option value="90">90° Clockwise</option>
                  <option value="180">180° Upside Down</option>
                  <option value="270">270° Counter-clockwise</option>
                </select>
              </div>
            )}

            {tab === 'watermark' && (
              <div className="grid-2" style={{ marginTop: 16, maxWidth: 520 }}>
                <div>
                  <label style={{ fontSize: 13, fontWeight: 600, display: 'block', marginBottom: 6 }}>
                    Watermark Text
                  </label>
                  <input
                    className="input"
                    value={watermarkText}
                    onChange={(e) => setWatermarkText(e.target.value)}
                  />
                </div>
                <div>
                  <label style={{ fontSize: 13, fontWeight: 600, display: 'block', marginBottom: 6 }}>
                    Opacity ({Math.round(watermarkOpacity * 100)}%)
                  </label>
                  <input
                    type="range"
                    min="0.08"
                    max="0.8"
                    step="0.02"
                    value={watermarkOpacity}
                    onChange={(e) => setWatermarkOpacity(parseFloat(e.target.value))}
                    style={{ width: '100%', marginTop: 8 }}
                  />
                </div>
              </div>
            )}

            <div className="row" style={{ marginTop: 16 }}>
              <button
                className="btn btn-primary"
                disabled={busy || !singleFile}
                onClick={() => {
                  if (tab === 'split') handleExtractOrRemove(false);
                  if (tab === 'remove') handleExtractOrRemove(true);
                  if (tab === 'rotate') handleRotate();
                  if (tab === 'watermark') handleWatermark();
                  if (tab === 'numbers') handlePageNumbers();
                }}
              >
                <Download size={15} /> {busy ? 'Processing…' : 'Apply & Download PDF'}
              </button>
            </div>
          </>
        )}
      </div>
    </div>
  );
}
