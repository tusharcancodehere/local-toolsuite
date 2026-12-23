import React, { useEffect, useRef, useState } from 'react';
import { FileUp, Download, RotateCw, FlipHorizontal } from 'lucide-react';

export default function ImageStudio({ notify }) {
  const [srcUrl, setSrcUrl] = useState('');
  const [fileName, setFileName] = useState('image');
  const [origSize, setOrigSize] = useState({ w: 0, h: 0, bytes: 0 });
  const [width, setWidth] = useState(0);
  const [height, setHeight] = useState(0);
  const [keepRatio, setKeepRatio] = useState(true);
  const [format, setFormat] = useState('image/webp');
  const [quality, setQuality] = useState(0.85);
  const [rotate, setRotate] = useState(0);
  const [flipH, setFlipH] = useState(false);
  const [grayscale, setGrayscale] = useState(false);
  const [brightness, setBrightness] = useState(100);
  const [contrast, setContrast] = useState(100);
  const [watermark, setWatermark] = useState('');
  const canvasRef = useRef(null);
  const imgRef = useRef(null);

  function onPick(e) {
    const f = e.target.files?.[0];
    if (!f) return;
    setFileName(f.name.replace(/\.[^.]+$/, ''));
    const url = URL.createObjectURL(f);
    const img = new Image();
    img.onload = () => {
      imgRef.current = img;
      setSrcUrl(url);
      setOrigSize({ w: img.width, h: img.height, bytes: f.size });
      setWidth(img.width);
      setHeight(img.height);
      setRotate(0);
      setFlipH(false);
    };
    img.src = url;
  }

  useEffect(() => {
    const img = imgRef.current;
    const canvas = canvasRef.current;
    if (!img || !canvas || !width || !height) return;

    const swapped = rotate % 180 !== 0;
    canvas.width = swapped ? height : width;
    canvas.height = swapped ? width : height;
    const ctx = canvas.getContext('2d');
    ctx.clearRect(0, 0, canvas.width, canvas.height);

    ctx.save();
    ctx.filter = `brightness(${brightness}%) contrast(${contrast}%) ${grayscale ? 'grayscale(100%)' : ''}`;
    ctx.translate(canvas.width / 2, canvas.height / 2);
    ctx.rotate((rotate * Math.PI) / 180);
    ctx.scale(flipH ? -1 : 1, 1);
    ctx.drawImage(img, -width / 2, -height / 2, width, height);
    ctx.restore();

    if (watermark.trim()) {
      ctx.save();
      ctx.font = `bold ${Math.max(18, Math.round(canvas.width / 22))}px Inter, sans-serif`;
      ctx.fillStyle = 'rgba(255,255,255,0.65)';
      ctx.shadowColor = 'rgba(0,0,0,0.45)';
      ctx.shadowBlur = 4;
      ctx.textAlign = 'right';
      ctx.fillText(watermark, canvas.width - 20, canvas.height - 20);
      ctx.restore();
    }
  }, [srcUrl, width, height, rotate, flipH, grayscale, brightness, contrast, watermark]);

  function onWidthChange(val) {
    const w = Math.max(1, parseInt(val, 10) || 1);
    setWidth(w);
    if (keepRatio && origSize.w) {
      setHeight(Math.max(1, Math.round((w * origSize.h) / origSize.w)));
    }
  }

  function onHeightChange(val) {
    const h = Math.max(1, parseInt(val, 10) || 1);
    setHeight(h);
    if (keepRatio && origSize.h) {
      setWidth(Math.max(1, Math.round((h * origSize.w) / origSize.h)));
    }
  }

  function download() {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ext = format.split('/')[1].replace('jpeg', 'jpg');
    canvas.toBlob(
      (blob) => {
        if (!blob) return;
        const url = URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = url;
        a.download = `${fileName}-edited.${ext}`;
        a.click();
        setTimeout(() => URL.revokeObjectURL(url), 1000);
        notify(`Saved ${(blob.size / 1024).toFixed(1)} KB (${ext.toUpperCase()})`);
      },
      format,
      quality
    );
  }

  return (
    <div>
      <div className="page-header">
        <div>
          <h1 className="page-title">Image Studio</h1>
          <p className="page-desc">
            Resize, compress, rotate, filter, watermark, and convert PNG/JPG/WebP locally in your browser.
          </p>
        </div>
        {srcUrl && (
          <button className="btn btn-primary" onClick={download}>
            <Download size={15} /> Export Image
          </button>
        )}
      </div>

      {!srcUrl ? (
        <div className="card">
          <label className="dropzone" style={{ display: 'block', padding: 54 }}>
            <FileUp size={32} style={{ color: 'var(--primary)', marginBottom: 10 }} />
            <div style={{ fontWeight: 600, fontSize: 15 }}>Upload an image to edit</div>
            <div style={{ fontSize: 13, color: 'var(--text-muted)', marginTop: 4 }}>
              Supports JPG, PNG, WebP, GIF, BMP
            </div>
            <input type="file" hidden accept="image/*" onChange={onPick} />
          </label>
        </div>
      ) : (
        <div className="grid-2" style={{ gridTemplateColumns: '300px 1fr' }}>
          <div className="card" style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
            <label className="btn btn-sm">
              <FileUp size={14} /> Replace Image
              <input type="file" hidden accept="image/*" onChange={onPick} />
            </label>
            <div style={{ fontSize: 12, color: 'var(--text-muted)' }}>
              Original: {origSize.w}×{origSize.h} ({(origSize.bytes / 1024).toFixed(1)} KB)
            </div>
            <div className="row">
              <div style={{ flex: 1 }}>
                <label style={{ fontSize: 12, fontWeight: 600 }}>Width</label>
                <input className="input" type="number" value={width} onChange={(e) => onWidthChange(e.target.value)} />
              </div>
              <div style={{ flex: 1 }}>
                <label style={{ fontSize: 12, fontWeight: 600 }}>Height</label>
                <input className="input" type="number" value={height} onChange={(e) => onHeightChange(e.target.value)} />
              </div>
            </div>
            <label className="row" style={{ fontSize: 13, cursor: 'pointer' }}>
              <input type="checkbox" checked={keepRatio} onChange={(e) => setKeepRatio(e.target.checked)} />
              Keep aspect ratio
            </label>
            <div className="row">
              <button className="btn btn-sm" onClick={() => setRotate((r) => (r + 90) % 360)}>
                <RotateCw size={14} /> Rotate 90°
              </button>
              <button className="btn btn-sm" onClick={() => setFlipH((f) => !f)}>
                <FlipHorizontal size={14} /> Flip
              </button>
            </div>
            <div>
              <label style={{ fontSize: 12, fontWeight: 600 }}>Brightness ({brightness}%)</label>
              <input type="range" min="40" max="180" value={brightness} onChange={(e) => setBrightness(e.target.value)} style={{ width: '100%' }} />
            </div>
            <div>
              <label style={{ fontSize: 12, fontWeight: 600 }}>Contrast ({contrast}%)</label>
              <input type="range" min="40" max="180" value={contrast} onChange={(e) => setContrast(e.target.value)} style={{ width: '100%' }} />
            </div>
            <label className="row" style={{ fontSize: 13, cursor: 'pointer' }}>
              <input type="checkbox" checked={grayscale} onChange={(e) => setGrayscale(e.target.checked)} />
              Grayscale
            </label>
            <div>
              <label style={{ fontSize: 12, fontWeight: 600 }}>Watermark Text</label>
              <input className="input" value={watermark} onChange={(e) => setWatermark(e.target.value)} placeholder="Optional text" />
            </div>
            <div>
              <label style={{ fontSize: 12, fontWeight: 600 }}>Output Format</label>
              <select className="select" value={format} onChange={(e) => setFormat(e.target.value)}>
                <option value="image/webp">WebP (smallest)</option>
                <option value="image/jpeg">JPEG</option>
                <option value="image/png">PNG (lossless)</option>
              </select>
            </div>
            {format !== 'image/png' && (
              <div>
                <label style={{ fontSize: 12, fontWeight: 600 }}>Quality ({Math.round(quality * 100)}%)</label>
                <input type="range" min="0.1" max="1" step="0.05" value={quality} onChange={(e) => setQuality(parseFloat(e.target.value))} style={{ width: '100%' }} />
              </div>
            )}
          </div>

          <div className="card" style={{ display: 'grid', placeItems: 'center', overflow: 'auto', minHeight: 420 }}>
            <canvas ref={canvasRef} style={{ maxWidth: '100%', maxHeight: 540, borderRadius: 8, boxShadow: 'var(--shadow)' }} />
          </div>
        </div>
      )}
    </div>
  );
}
