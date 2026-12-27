'use client';

import { useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import Link from 'next/link';
import { assessScanQuality } from '@/lib/image-quality';

// Pixel-bucket feature extraction for fecal screening (builtin-fecal-v1 pipeline).
function extractFeatures(img) {
  const N = 128;
  const canvas = document.createElement('canvas');
  canvas.width = N;
  canvas.height = N;
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  const scale = Math.max(N / img.width, N / img.height);
  const w = Math.max(1, Math.round(img.width * scale));
  const h = Math.max(1, Math.round(img.height * scale));
  ctx.drawImage(img, (N - w) / 2, (N - h) / 2, w, h);
  const data = ctx.getImageData(0, 0, N, N).data;

  const buckets = { white: 0, red: 0, orange: 0, yellow: 0, green: 0, brown: 0, black: 0, other: 0 };
  let sum = 0, sumSq = 0, edge = 0;
  const n = N * N;
  const lum = new Float32Array(n);

  for (let i = 0, p = 0; i < data.length; i += 4, p++) {
    const r = data[i], g = data[i + 1], b = data[i + 2];
    const L = 0.299 * r + 0.587 * g + 0.114 * b;
    lum[p] = L;
    sum += L;
    sumSq += L * L;

    if (r > 205 && g > 205 && b > 175) buckets.white++;
    else if (r > 120 && g < r * 0.55 && b < r * 0.62) buckets.red++;
    else if (r > 170 && g > 88 && g < r * 0.72 && b < r * 0.58 && r - b > 70 && g - b > 25) buckets.orange++;
    else if (r > 165 && g > 148 && b < 135 && g - b > 50 && r - g < 72) buckets.yellow++;
    else if (g > 100 && g - r > 24 && g - b > 20) buckets.green++;
    else if (Math.max(r, g, b) < 72) buckets.black++;
    else if (r > 70 && g > 38 && r > g && g >= b && r - b > 22) buckets.brown++;
    else buckets.other++;
  }

  const mean = sum / n;
  const std = Math.sqrt(Math.max(0, sumSq / n - mean * mean));
  for (let y = 1; y < N - 1; y++) {
    for (let x = 1; x < N - 1; x++) {
      const i = y * N + x;
      const gx = Math.abs(lum[i + 1] - lum[i - 1]);
      const gy = Math.abs(lum[i + N] - lum[i - N]);
      if (gx + gy > 32) edge++;
    }
  }

  const f = {
    brown: +(buckets.brown / n).toFixed(4),
    red: +(buckets.red / n).toFixed(4),
    green: +(buckets.green / n).toFixed(4),
    yellow: +(buckets.yellow / n).toFixed(4),
    white: +(buckets.white / n).toFixed(4),
    orange: +(buckets.orange / n).toFixed(4),
    black: +(buckets.black / n).toFixed(4),
    brightness: +mean.toFixed(1),
    contrast: +std.toFixed(1),
    edgeDensity: +(edge / n).toFixed(4),
  };

  // Preview thumbnail (256px JPEG) — kept only for the preview, not sent anywhere.
  const pv = document.createElement('canvas');
  pv.width = 256; pv.height = 256;
  const pscale = Math.max(256 / img.width, 256 / img.height);
  pv.getContext('2d').drawImage(img, (256 - img.width * pscale) / 2, (256 - img.height * pscale) / 2, img.width * pscale, img.height * pscale);
  return { features: f, thumb: pv.toDataURL('image/jpeg', 0.7) };
}

const CLASS_COLORS = { Healthy: '#34a853', Coccidiosis: '#ea4335', Salmonella: '#e37400', Newcastle: '#7c3aed' };

export default function FecalClient({ flocks }) {
  const router = useRouter();
  const fileRef = useRef(null);
  const [flockId, setFlockId] = useState('');
  const [preview, setPreview] = useState(null);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const [result, setResult] = useState(null);

  function handleFile(file) {
    setErr(''); setResult(null);
    if (!file || !file.type.startsWith('image/')) return setErr('Please choose an image file.');
    const reader = new FileReader();
    reader.onload = () => setPreview(reader.result);
    reader.readAsDataURL(file);
  }

  async function analyze() {
    if (!preview) return;
    setBusy(true); setErr('');
    try {
      const img = new Image();
      img.src = preview;
      await img.decode();
      const { features } = extractFeatures(img);
      // Quality gate: same discipline as the weight analyzer — a dark, flat or
      // blurry dropping photo must not produce a disease screening result.
      const q = assessScanQuality(features, { module: 'fecal' });
      if (!q.ok) {
        setErr(q.issues.filter((i) => i.severity === 'block').map((i) => i.message).join(' '));
        setResult(null);
        setBusy(false);
        return;
      }
      const res = await fetch('/api/analyze-fecal', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ features, flockId }),
      });
      const data = await res.json();
      if (!res.ok) {
        setErr(data.error || 'Scan failed');
        setResult(null);
      } else {
        setResult(data);
        router.refresh();
      }
    } catch (e) {
      setErr('Could not process the image: ' + e.message);
    }
    setBusy(false);
  }

  const probs = result?.probabilities ? Object.entries(result.probabilities).sort((a, b) => b[1] - a[1]) : null;
  const sevChip = result ? (result.severity === 'High' ? 'red' : result.severity === 'Medium' ? 'amber' : 'green') : 'grey';

  return (
    <>
      <div className="card">
        <h3>1. Pick the dropping photo <span className="hright">works best in daylight, top-down</span></h3>
        {flocks.length > 0 && (
          <div className="row" style={{ marginBottom: 12 }}>
            <div className="field" style={{ flex: 2 }}>
              <label>Which flock (optional)</label>
              <select value={flockId} onChange={(e) => setFlockId(e.target.value)}>
                <option value="">Not linked to a flock</option>
                {flocks.map((f) => <option key={f.id} value={f.id}>{f.code} — {f.breed}</option>)}
              </select>
            </div>
          </div>
        )}
        <div
          className="drop"
          onClick={() => fileRef.current?.click()}
          onDragOver={(e) => { e.preventDefault(); e.currentTarget.classList.add('drag'); }}
          onDragLeave={(e) => e.currentTarget.classList.remove('drag')}
          onDrop={(e) => { e.preventDefault(); e.currentTarget.classList.remove('drag'); handleFile(e.dataTransfer.files[0]); }}
        >
          <input ref={fileRef} type="file" accept="image/*" capture="environment" style={{ display: 'none' }} onChange={(e) => handleFile(e.target.files?.[0])} />
          <svg width="34" height="34" viewBox="0 0 24 24" fill="none" stroke="#1a73e8" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round"><path d="M12 4.5c2.8 0 4.9 3.9 4.9 7.4a4.9 4.9 0 0 1-9.8 0c0-3.5 2.1-7.4 4.9-7.4Z" /><path d="M9.4 12.6c0 1.6.6 2.8 1.8 3.4" /><path d="M5 20.5h14" /></svg>
          <div className="big">{preview ? 'Photo ready — tap Analyze below' : 'Tap to take / choose a dropping photo'}</div>
          <div className="small">or drag &amp; drop · image never leaves your device, only colour statistics are analysed</div>
        </div>
        {preview && (
          <div style={{ display: 'flex', gap: 14, marginTop: 12, alignItems: 'center' }}>
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src={preview} alt="Selected dropping" style={{ width: 96, height: 96, objectFit: 'cover', borderRadius: 12, border: '1px solid var(--border)' }} />
            <div className="muted" style={{ flex: 1 }}>A fresh, well-lit sample gives the most reliable screening. Wipe the lens before shooting.</div>
          </div>
        )}
        <div className="row mt12">
          <button className="btn b-teal" onClick={analyze} disabled={busy || !preview}>{busy ? 'Screening…' : 'Analyze Dropping'}</button>
          {preview && <button className="btn b-ghost" onClick={() => { setPreview(null); setResult(null); }}>Clear</button>}
          {err && <span className="muted" style={{ color: '#d93025', alignSelf: 'center' }}>{err}</span>}
        </div>
      </div>

      {result && (
        <div className="card">
          <h3>2. Screening result <span className="hright"><span className={`chip ${sevChip}`}>{result.severity} severity</span></span></h3>
          <div style={{ display: 'flex', gap: 16, flexWrap: 'wrap', alignItems: 'center' }}>
            <div style={{ flex: 1, minWidth: 220 }}>
              <div style={{ fontSize: 26, fontWeight: 900, color: CLASS_COLORS[result.prediction] || 'var(--text)' }}>{result.prediction}</div>
              <div className="muted">confidence {result.confidence}% · engine {result.engine}{result.saved ? ' · saved to history' : ''}</div>
            </div>
            <div style={{ flex: 1.4, minWidth: 240 }}>
              {probs?.map(([cls, val]) => (
                <div key={cls} style={{ marginBottom: 7 }}>
                  <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 11.5, fontWeight: 700 }}>
                    <span>{cls}</span><span className="muted">{val}%</span>
                  </div>
                  <div className="bar"><div style={{ width: `${Math.min(100, val)}%`, background: CLASS_COLORS[cls] || 'var(--primary)' }} /></div>
                </div>
              ))}
            </div>
          </div>
          <div className={`mt12 ${result.prediction === 'Healthy' ? 'successbox' : 'warning'}`}>
            <b>Recommended action:</b> {result.action}
          </div>
          {result.notes?.length ? <div className="warning mt8">{result.notes.join(' ')}</div> : null}
          <p className="muted mt8">{result.disclaimer || 'AI screening is not a diagnosis. Confirm with a vet or lab test before treating the flock.'}</p>
        </div>
      )}
    </>
  );
}
