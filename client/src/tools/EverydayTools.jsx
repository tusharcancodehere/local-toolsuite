import React, { useEffect, useState } from 'react';
import QRCode from 'qrcode';
import { rustPassword } from '../api.js';
import { Copy, Download, Play, Pause, RotateCcw, Zap } from 'lucide-react';

export default function EverydayTools({ notify }) {
  const [tab, setTab] = useState('qr');

  // QR
  const [qrText, setQrText] = useState('http://127.0.0.1:5173');
  const [qrUrl, setQrUrl] = useState('');

  // Password
  const [pwLen, setPwLen] = useState(16);
  const [pwUpper, setPwUpper] = useState(true);
  const [pwDigits, setPwDigits] = useState(true);
  const [pwSymbols, setPwSymbols] = useState(true);
  const [pwResult, setPwResult] = useState({ password: '', strength: '', entropy: 0 });

  // Unit Converter
  const [unitVal, setUnitVal] = useState(1);
  const [unitType, setUnitType] = useState('km-mi');

  // EMI Calculator
  const [principal, setPrincipal] = useState(500000);
  const [rate, setRate] = useState(8.5);
  const [months, setMonths] = useState(60);

  // Timer
  const [seconds, setSeconds] = useState(25 * 60);
  const [running, setRunning] = useState(false);

  useEffect(() => {
    QRCode.toDataURL(qrText || ' ', { width: 260, margin: 2 })
      .then(setQrUrl)
      .catch(() => setQrUrl(''));
  }, [qrText]);

  useEffect(() => {
    if (!running) return;
    const id = setInterval(() => {
      setSeconds((s) => (s > 0 ? s - 1 : 0));
    }, 1000);
    return () => clearInterval(id);
  }, [running]);

  async function generatePassword() {
    try {
      const data = await rustPassword({
        length: Number(pwLen),
        upper: pwUpper,
        lower: true,
        digits: pwDigits,
        symbols: pwSymbols,
        count: 1,
      });
      setPwResult({
        password: data.passwords[0],
        strength: data.strength,
        entropy: data.entropy,
      });
      notify('Generated with Rust engine!');
    } catch {
      let chars = 'abcdefghijklmnopqrstuvwxyz';
      if (pwUpper) chars += 'ABCDEFGHIJKLMNOPQRSTUVWXYZ';
      if (pwDigits) chars += '0123456789';
      if (pwSymbols) chars += '!@#$%^&*()-_=+[]{}';
      const arr = new Uint32Array(Number(pwLen));
      crypto.getRandomValues(arr);
      const pw = Array.from(arr, (n) => chars[n % chars.length]).join('');
      const entropy = Math.round(pwLen * Math.log2(chars.length) * 10) / 10;
      setPwResult({
        password: pw,
        strength: entropy >= 80 ? 'Very Strong' : entropy >= 60 ? 'Strong' : 'Moderate',
        entropy,
      });
      notify('Rust offline — generated via Web Crypto.');
    }
  }

  function convertUnit(val, type) {
    const n = parseFloat(val) || 0;
    const map = {
      'km-mi': `${(n * 0.621371).toFixed(4)} miles`,
      'mi-km': `${(n * 1.60934).toFixed(4)} km`,
      'kg-lb': `${(n * 2.20462).toFixed(4)} lbs`,
      'lb-kg': `${(n * 0.453592).toFixed(4)} kg`,
      'c-f': `${((n * 9) / 5 + 32).toFixed(2)} °F`,
      'f-c': `${(((n - 32) * 5) / 9).toFixed(2)} °C`,
      'mb-gb': `${(n / 1024).toFixed(4)} GB`,
    };
    return map[type] || '';
  }

  const monthlyRate = Number(rate) / 12 / 100;
  const emi =
    monthlyRate > 0
      ? (Number(principal) * monthlyRate * Math.pow(1 + monthlyRate, Number(months))) /
        (Math.pow(1 + monthlyRate, Number(months)) - 1)
      : Number(principal) / Math.max(1, Number(months));
  const totalPay = emi * Number(months);

  const mm = String(Math.floor(seconds / 60)).padStart(2, '0');
  const ss = String(seconds % 60).padStart(2, '0');

  return (
    <div>
      <div className="page-header">
        <div>
          <h1 className="page-title">Everyday Utilities</h1>
          <p className="page-desc">QR generator, secure password generator, unit converter, EMI calculator &amp; Pomodoro timer.</p>
        </div>
      </div>

      <div className="tabs">
        {[
          { id: 'qr', label: 'QR Code Generator' },
          { id: 'password', label: 'Password Generator' },
          { id: 'unit', label: 'Unit Converter' },
          { id: 'emi', label: 'Loan / EMI Calc' },
          { id: 'timer', label: 'Pomodoro Timer' },
        ].map((t) => (
          <button key={t.id} className={`tab ${tab === t.id ? 'active' : ''}`} onClick={() => setTab(t.id)}>
            {t.label}
          </button>
        ))}
      </div>

      <div className="card">
        {tab === 'qr' && (
          <div className="grid-2" style={{ alignItems: 'center' }}>
            <div>
              <label style={{ fontSize: 13, fontWeight: 600, display: 'block', marginBottom: 6 }}>
                URL, Text, Wi-Fi, or UPI String
              </label>
              <textarea className="textarea" value={qrText} onChange={(e) => setQrText(e.target.value)} />
              {qrUrl && (
                <a className="btn btn-primary" style={{ marginTop: 12, textDecoration: 'none' }} href={qrUrl} download="qrcode.png">
                  <Download size={14} /> Download PNG
                </a>
              )}
            </div>
            <div style={{ textAlign: 'center' }}>
              {qrUrl && <img src={qrUrl} alt="QR Code" style={{ borderRadius: 12, border: '1px solid var(--border)', padding: 10, background: '#fff' }} />}
            </div>
          </div>
        )}

        {tab === 'password' && (
          <>
            <div className="row" style={{ marginBottom: 14 }}>
              <label style={{ fontSize: 13, fontWeight: 600 }}>Length: {pwLen}</label>
              <input type="range" min="8" max="64" value={pwLen} onChange={(e) => setPwLen(e.target.value)} />
              <label className="row" style={{ fontSize: 13 }}><input type="checkbox" checked={pwUpper} onChange={(e) => setPwUpper(e.target.checked)} /> A-Z</label>
              <label className="row" style={{ fontSize: 13 }}><input type="checkbox" checked={pwDigits} onChange={(e) => setPwDigits(e.target.checked)} /> 0-9</label>
              <label className="row" style={{ fontSize: 13 }}><input type="checkbox" checked={pwSymbols} onChange={(e) => setPwSymbols(e.target.checked)} /> Symbols</label>
              <button className="btn btn-primary" onClick={generatePassword}><Zap size={14} /> Generate</button>
            </div>
            {pwResult.password && (
              <div className="row" style={{ justifyContent: 'space-between', background: 'var(--surface-2)', padding: 14, borderRadius: 8 }}>
                <div>
                  <div className="mono" style={{ fontSize: 18, fontWeight: 600, wordBreak: 'break-all' }}>{pwResult.password}</div>
                  <div style={{ fontSize: 12, color: 'var(--text-muted)', marginTop: 4 }}>
                    Strength: <strong>{pwResult.strength}</strong> ({pwResult.entropy} bits entropy)
                  </div>
                </div>
                <button className="btn" onClick={() => { navigator.clipboard.writeText(pwResult.password); notify('Password copied!'); }}>
                  <Copy size={14} /> Copy
                </button>
              </div>
            )}
          </>
        )}

        {tab === 'unit' && (
          <div className="grid-2" style={{ maxWidth: 560 }}>
            <div>
              <label style={{ fontSize: 13, fontWeight: 600, display: 'block', marginBottom: 6 }}>Value</label>
              <input className="input" type="number" value={unitVal} onChange={(e) => setUnitVal(e.target.value)} />
            </div>
            <div>
              <label style={{ fontSize: 13, fontWeight: 600, display: 'block', marginBottom: 6 }}>Conversion</label>
              <select className="select" value={unitType} onChange={(e) => setUnitType(e.target.value)}>
                <option value="km-mi">Kilometers → Miles</option>
                <option value="mi-km">Miles → Kilometers</option>
                <option value="kg-lb">Kilograms → Pounds</option>
                <option value="lb-kg">Pounds → Kilograms</option>
                <option value="c-f">Celsius → Fahrenheit</option>
                <option value="f-c">Fahrenheit → Celsius</option>
                <option value="mb-gb">MB → GB</option>
              </select>
            </div>
            <div className="stat-box" style={{ gridColumn: '1 / -1' }}>
              <div className="stat-value">{convertUnit(unitVal, unitType)}</div>
              <div className="stat-label">Result</div>
            </div>
          </div>
        )}

        {tab === 'emi' && (
          <div className="grid-2">
            <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
              <div>
                <label style={{ fontSize: 13, fontWeight: 600 }}>Loan Amount</label>
                <input className="input" type="number" value={principal} onChange={(e) => setPrincipal(e.target.value)} />
              </div>
              <div>
                <label style={{ fontSize: 13, fontWeight: 600 }}>Annual Interest Rate (%)</label>
                <input className="input" type="number" step="0.1" value={rate} onChange={(e) => setRate(e.target.value)} />
              </div>
              <div>
                <label style={{ fontSize: 13, fontWeight: 600 }}>Tenure (Months)</label>
                <input className="input" type="number" value={months} onChange={(e) => setMonths(e.target.value)} />
              </div>
            </div>
            <div className="grid-stats" style={{ alignContent: 'center' }}>
              <div className="stat-box"><div className="stat-value">{Math.round(emi).toLocaleString()}</div><div className="stat-label">Monthly EMI</div></div>
              <div className="stat-box"><div className="stat-value">{Math.round(totalPay - Number(principal)).toLocaleString()}</div><div className="stat-label">Total Interest</div></div>
              <div className="stat-box"><div className="stat-value">{Math.round(totalPay).toLocaleString()}</div><div className="stat-label">Total Payable</div></div>
            </div>
          </div>
        )}

        {tab === 'timer' && (
          <div style={{ textAlign: 'center', padding: '24px 0' }}>
            <div style={{ fontSize: 64, fontWeight: 800, fontFamily: 'var(--font-mono)', letterSpacing: '0.04em' }}>
              {mm}:{ss}
            </div>
            <div className="row" style={{ justifyContent: 'center', marginTop: 18 }}>
              <button className="btn btn-primary" onClick={() => setRunning((r) => !r)}>
                {running ? <><Pause size={15} /> Pause</> : <><Play size={15} /> Start</>}
              </button>
              <button className="btn" onClick={() => { setRunning(false); setSeconds(25 * 60); }}>
                <RotateCcw size={15} /> 25m
              </button>
              <button className="btn" onClick={() => { setRunning(false); setSeconds(5 * 60); }}>
                5m Break
              </button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
