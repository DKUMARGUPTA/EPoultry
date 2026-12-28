'use client';

import { useRef, useState, useEffect } from 'react';
import { useRouter } from 'next/navigation';
import { BREEDS, getExpectedWeight } from '@/lib/growth';
import { assessScanQuality, computeImageStats } from '@/lib/image-quality';

const W_MAX = 880;
const CV_W = 520; // processing width for blob detection

function log(msg, sink) { sink((l) => [...l, msg]); }

export default function AnalyzerClient({ flockOptions, initial }) {
  const router = useRouter();
  const [breed, setBreed] = useState(initial.breed);
  const [age, setAge] = useState(initial.age);
  const [flockId, setFlockId] = useState(String(initial.flockId || ''));
  const [imgReady, setImgReady] = useState(false);
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState(null);
  const [logs, setLogs] = useState(['⚙ EPoultry v7.1 — AI Flock Analyzer ready']);
  const [saveMsg, setSaveMsg] = useState('');
  const [qBlocked, setQBlocked] = useState(null);
  const [drag, setDrag] = useState(false);
  const [breedSuggest, setBreedSuggest] = useState(null);
  const [contribMsg, setContribMsg] = useState('');
  const [calWeights, setCalWeights] = useState({});
  const [calMsg, setCalMsg] = useState('');
  const [calBusy, setCalBusy] = useState(false);

  const fileRef = useRef(null);
  const cvRef = useRef(null);
  const baseRef = useRef(null); // {im, w, h}
  const workRef = useRef(null); // offscreen canvas with the loaded photo
  const detRef = useRef(null); // {pw, ph, ...}

  const expected = getExpectedWeight(breed, Math.max(1, age));

  useEffect(() => { log(`📊 ${BREEDS[breed]?.name}: Day ${age} → expected avg ${expected.mixed} kg`, setLogs); }, [breed, age]);

  // Paint the loaded photo onto the visible canvas once it exists
  useEffect(() => {
    if (imgReady && workRef.current && cvRef.current) {
      const cv = cvRef.current;
      cv.width = workRef.current.width;
      cv.height = workRef.current.height;
      cv.getContext('2d').drawImage(workRef.current, 0, 0);
    }
  }, [imgReady]);

  function onPickFile(f) {
    if (!f) return;
    const r = new FileReader();
    r.onload = (ev) => {
      const im = new Image();
      im.onload = () => {
        const s = Math.min(1, W_MAX / im.width);
        const w = Math.round(im.width * s), h = Math.round(im.height * s);
        const work = document.createElement('canvas');
        work.width = w; work.height = h;
        work.getContext('2d', { willReadFrequently: true }).drawImage(im, 0, 0, w, h);
        workRef.current = work;
        baseRef.current = { im, w, h };
        setImgReady(true); setResult(null); setSaveMsg('');
        log(`📷 Photo loaded: ${w}×${h}px — click "Analyze Flock"`, setLogs);
      };
      im.src = ev.target.result;
    };
    r.readAsDataURL(f);
  }

  function detectBlobs(cv) {
    // Downscale the working canvas into a CV_W-wide processing grid
    const pw = CV_W, ph = Math.max(1, Math.round((cv.height / cv.width) * CV_W));
    const tmp = document.createElement('canvas');
    tmp.width = pw; tmp.height = ph;
    const tctx = tmp.getContext('2d', { willReadFrequently: true });
    tctx.drawImage(cv, 0, 0, pw, ph);
    const small = tctx.getImageData(0, 0, pw, ph);
    const d = small.data;
    const mask = new Uint8Array(pw * ph);
    let maskCount = 0;
    for (let i = 0; i < pw * ph; i++) {
      const r = d[i * 4], g = d[i * 4 + 1], b = d[i * 4 + 2];
      // white/cream birds (all channels bright)
      const light = Math.min(r, g, b) > 170;
      // pale-yellow birds — bright enough to stay distinct from rice-husk litter (~150/116/82)
      const paleYellow = r > 200 && g > 180 && b > 140 && (r - b) > 30 && (r - b) < 90;
      if (light || paleYellow) { mask[i] = 1; maskCount++; }
    }
    // Connected components (8-connectivity, iterative flood fill)
    const visited = new Uint8Array(pw * ph);
    const blobs = [];
    const minArea = Math.max(120, Math.round(pw * ph * 0.0004));
    const stack = new Int32Array(pw * ph);
    for (let start = 0; start < pw * ph; start++) {
      if (!mask[start] || visited[start]) continue;
      let sp = 0; stack[sp++] = start; visited[start] = 1;
      let area = 0, sx = 0, sy = 0, minX = pw, maxX = 0, minY = ph, maxY = 0;
      while (sp > 0) {
        const p = stack[--sp];
        const x = p % pw, y = (p / pw) | 0;
        area++; sx += x; sy += y;
        if (x < minX) minX = x; if (x > maxX) maxX = x;
        if (y < minY) minY = y; if (y > maxY) maxY = y;
        for (let dy = -1; dy <= 1; dy++) {
          for (let dx = -1; dx <= 1; dx++) {
            const nx = x + dx, ny = y + dy;
            if (nx < 0 || ny < 0 || nx >= pw || ny >= ph) continue;
            const np = ny * pw + nx;
            if (mask[np] && !visited[np]) { visited[np] = 1; stack[sp++] = np; }
          }
        }
        if (area > pw * ph * 0.35) break; // gigantic blob — skip rest
      }
      if (area >= minArea && area <= pw * ph * 0.35) {
        blobs.push({ cx: sx / area, cy: sy / area, area, x: minX, y: minY, w: maxX - minX + 1, h: maxY - minY + 1 });
        if (blobs.length >= 400) break;
      }
    }
    return { blobs, coverage: maskCount / (pw * ph), pw, ph, minArea, stats: computeImageStats(d, pw, ph) };
  }

  async function analyze() {
    if (!baseRef.current || busy) return;
    setBusy(true); setResult(null); setSaveMsg('');
    log('🔍 Analyzing flock…', setLogs);

    const cv = cvRef.current;
    const det = detectBlobs(cv);
    detRef.current = det;
    log(`   Bird-like coverage: ${(det.coverage * 100).toFixed(1)}% · regions: ${det.blobs.length} (min area ${det.minArea}px)`, setLogs);

    // Quality gate: a dark/blurry/washed-out photo must never produce a scan.
    const q = assessScanQuality({ ...det.stats, coverage: det.coverage, blobCount: det.blobs.length }, { module: 'weight' });
    log(`   Photo quality: ${q.score}/100`, setLogs);
    for (const issue of q.issues) log(`   ${issue.severity === 'block' ? '⛔' : '⚠️'} ${issue.message}`, setLogs);
    if (!q.ok) {
      setResult(null);
      setQBlocked(q);
      setBusy(false);
      return;
    }
    setQBlocked(null);

    const jpeg = cv.toDataURL('image/jpeg', 0.85);
    const payload = {
      imageBase64: jpeg.split(',')[1],
      mimeType: 'image/jpeg',
      blobs: det.blobs,
      coverage: det.coverage,
      params: { breed, age, flockId: flockId || undefined },
    };

    try {
      const res = await fetch('/api/analyze', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(payload) });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Analysis failed');
      setResult(data);
      setCalMsg('');
      setCalWeights({});
      log(`   Engine: ${data.engine} · confidence: ${data.confidence}`, setLogs);
      log(`   Birds: ${data.count} · ${data.showKg === false ? 'demo mode — no kg until calibrated' : `avg ${data.avgWeight} kg`} · uniformity ${data.uniformity ?? '—'}% · risk ${data.riskLevel}`, setLogs);
      if (data.saved) log(`   💾 Saved to database`, setLogs);
      drawOverlay(data);
    } catch (e) {
      log(`   ❌ ${e.message}`, setLogs);
    }
    setBusy(false);
  }

  function drawOverlay(data) {
    const cv = cvRef.current;
    const ctx = cv.getContext('2d');
    ctx.drawImage(baseRef.current.im, 0, 0, cv.width, cv.height);
    const det = detRef.current;
    const pw = det?.pw || CV_W, ph = det?.ph || Math.round((cv.height / cv.width) * CV_W);
    const kx = cv.width / pw, ky = cv.height / ph;
    for (const b of data.birds || []) {
      const col = b.status === 'critical' ? '#ea4335' : b.status === 'small' ? '#fbbc04' : '#34a853';
      ctx.strokeStyle = col; ctx.lineWidth = 2;
      let lx, ly;
      if (b.bbox && b.bbox.length >= 4) {
        const [x1, y1, x2, y2] = b.bbox;
        ctx.strokeRect(x1, y1, x2 - x1, y2 - y1);
        lx = x1; ly = y1;
      } else if (b.cx != null && b.cy != null) {
        const cx = b.cx * kx, cy = b.cy * ky;
        const r = Math.max(11, Math.sqrt(b.area || 600) * kx * 0.6);
        ctx.beginPath(); ctx.arc(cx, cy, r, 0, Math.PI * 2); ctx.stroke();
        lx = cx - r; ly = cy - r;
      } else continue;
      if (b.weight != null) {
        ctx.fillStyle = 'rgba(0,0,0,.72)';
        ctx.fillRect(Math.max(0, lx), Math.max(0, ly - 15), 54, 13);
        ctx.fillStyle = '#fff'; ctx.font = '10px sans-serif';
        ctx.fillText(`${b.weight}kg`, Math.max(0, lx) + 2, Math.max(9, ly - 4));
      }
    }
  }

  async function saveTo() {
    if (!result || !flockId || result.saved) return;
    const res = await fetch('/api/analyses', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ flockId, payload: result }) });
    const data = await res.json();
    if (res.ok) {
      setResult({ ...result, saved: true });
      setSaveMsg('Saved to flock — see it on the flock page and in Reports.');
      log('💾 Result linked to flock', setLogs);
      router.refresh();
    } else setSaveMsg(data.error || 'Save failed');
  }

  function extractColorFeatures(cv) {
    const N = 96;
    const tmp = document.createElement('canvas');
    tmp.width = N; tmp.height = N;
    const tctx = tmp.getContext('2d', { willReadFrequently: true });
    const s = Math.max(N / cv.width, N / cv.height);
    tctx.drawImage(cv, (N - cv.width * s) / 2, (N - cv.height * s) / 2, cv.width * s, cv.height * s);
    const d = tctx.getImageData(0, 0, N, N).data;
    const n = N * N;
    const b = { white: 0, yellow: 0, brown: 0, black: 0, orange: 0 };
    for (let i = 0; i < d.length; i += 4) {
      const r = d[i], g = d[i + 1], bl = d[i + 2];
      if (r > 205 && g > 205 && bl > 185) b.white++;
      else if (r > 190 && g > 170 && bl > 120 && r - bl > 40) b.yellow++;
      else if (r > 80 && r > g && g >= bl && r - bl > 30) b.brown++;
      else if (Math.max(r, g, bl) < 70) b.black++;
      else if (r > 200 && g > 110 && bl < 110) b.orange++;
    }
    return { white: b.white / n, yellow: b.yellow / n, brown: b.brown / n, black: b.black / n, orange: b.orange / n };
  }

  async function detectBreed() {
    if (!cvRef.current) return;
    try {
      const features = extractColorFeatures(cvRef.current);
      const res = await fetch('/api/analyze-breed', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ features }) });
      const data = await res.json();
      if (!res.ok) return setBreedSuggest({ error: data.error });
      setBreedSuggest(data);
      if (data.suggestion === 'Cobb430Y' || data.suggestion === 'Ross308') setBreed(data.suggestion);
    } catch (e) {
      setBreedSuggest({ error: e.message });
    }
  }

  async function contributeSample() {
    if (!result) return;
    const res = await fetch('/api/training-samples', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ flockId: flockId || undefined, birdCount: result.count, avgWeight: result.avgWeight, breed, age }),
    });
    const data = await res.json();
    setContribMsg(res.ok ? `Thanks — dataset now has ${data.count} verified pairs!` : data.error || 'Contribution failed');
  }

  function retake() {
    baseRef.current = null; workRef.current = null; detRef.current = null;
    setImgReady(false); setResult(null); setSaveMsg(''); setBreedSuggest(null); setContribMsg('');
    setCalWeights({}); setCalMsg('');
    if (fileRef.current) fileRef.current.value = '';
  }

  // --- Teach Mode (Phase 1): calibrate the selected flock from the last scan ---
  // The fit only needs (area, weight) pairs of representative birds — take up
  // to 5 birds spread across the detected size range.
  const calBirds = (() => {
    const birds = (result?.birds || []).filter((b) => b.areaPx > 0);
    if (!birds.length) return [];
    const sorted = [...birds].sort((a, b) => a.areaPx - b.areaPx);
    const n = Math.min(5, sorted.length);
    const picked = [];
    const seen = new Set();
    for (let i = 0; i < n; i++) {
      const b = sorted[Math.round((i * (sorted.length - 1)) / Math.max(1, n - 1))];
      if (!seen.has(b.id)) { seen.add(b.id); picked.push(b); }
    }
    return picked;
  })();

  async function submitCalibration() {
    if (!flockId || calBusy) return;
    const samples = calBirds
      .map((b) => ({ areaPx: b.areaPx, weightKg: parseFloat(calWeights[b.id]) }))
      .filter((s) => Number.isFinite(s.weightKg) && s.weightKg > 0);
    if (samples.length < 3) {
      setCalMsg('Enter scale weights for at least 3 birds (kg).');
      return;
    }
    setCalBusy(true); setCalMsg('');
    try {
      const res = await fetch('/api/calibrate', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ flockId, samples }) });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Calibration failed');
      setCalMsg(`${data.message} (R² = ${data.rSquared})`);
      log(`   🎓 Teach Mode: ${data.status} — R² ${data.rSquared} · ${data.sampleCount} weighed birds`, setLogs);
      if (data.status === 'calibrated') {
        setCalMsg('Calibrated — re-running the scan with real weights…');
        setTimeout(() => analyze(), 400);
      }
    } catch (e) {
      setCalMsg(e.message);
    }
    setCalBusy(false);
  }

  const riskClass = result?.riskLevel === 'High' ? 'bad' : result?.riskLevel === 'Medium' ? 'warn' : result?.riskLevel === 'Low' ? 'good' : 'grey';

  return (
    <>
      <div className="page-title">AI Flock Analyzer</div>
      <div className="page-sub">Photo-based bird detection, weight estimation, uniformity and risk — engine-pluggable (built-in heuristic now, your YOLO model later)</div>

      <div className="card">
        <h3>Flock Configuration</h3>
        <div className="row">
          <div className="field">
            <label>Breed</label>
            <div style={{ display: 'flex', gap: 6 }}>
              <select value={breed} onChange={(e) => setBreed(e.target.value)} style={{ flex: 1 }}>
                {Object.values(BREEDS).map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}
              </select>
              <button type="button" className="btn b-ghost sm" onClick={detectBreed} disabled={!imgReady} title="Experimental breed suggestion from plumage colour">AI Detect</button>
            </div>
            {breedSuggest && (
              <div className="muted" style={{ marginTop: 5, fontSize: 11 }}>
                {breedSuggest.error ? breedSuggest.error : (
                  <>
                    Suggestion: <b>{breedSuggest.label}</b> ({breedSuggest.confidence}%){' '}
                    {breedSuggest.suggestion === 'Cobb430Y' || breedSuggest.suggestion === 'Ross308' ? '— applied below' : '— confirm manually'}
                  </>
                )}
              </div>
            )}
          </div>
          <div className="field"><label>Age (days)</label><input type="number" min="1" max="70" value={age} onChange={(e) => setAge(parseInt(e.target.value) || 1)} /></div>
          <div className="field"><label>Expected Avg (curve)</label><input readOnly value={`${expected.mixed} kg${expected.estimated ? ' · interpolated' : ''}`} /></div>
          <div className="field">
            <label>Save result to flock</label>
            <select value={flockId} onChange={(e) => setFlockId(e.target.value)}>
              <option value="">— don&apos;t save —</option>
              {flockOptions.map((f) => <option key={f.id} value={f.id}>{f.code} · Day {f.age}</option>)}
            </select>
          </div>
        </div>
      </div>

      <div className="card">
        <h3>Photo Analysis</h3>
        {!imgReady ? (
          <button
            type="button"
            className={`drop ${drag ? 'drag' : ''}`}
            onClick={() => fileRef.current?.click()}
            onDragOver={(e) => { e.preventDefault(); setDrag(true); }}
            onDragLeave={() => setDrag(false)}
            onDrop={(e) => { e.preventDefault(); setDrag(false); onPickFile(e.dataTransfer.files[0]); }}
          >
            <div style={{ fontSize: 30 }}>📸</div>
            <div className="big">Take / Upload a sample photo</div>
            <div className="small">Top-down angle, good lighting, birds visible individually — tap to use camera on mobile</div>
            <input ref={fileRef} type="file" accept="image/*" capture="environment" hidden onChange={(e) => onPickFile(e.target.files[0])} />
          </button>
        ) : (
          <div id="stage" style={{ display: 'block' }}>
            <canvas ref={cvRef} id="cv" />
            <div className="legend">
              <span className="lg" style={{ background: '#34a853' }}>Normal</span>
              <span className="lg" style={{ background: '#fbbc04', color: '#333' }}>Small &lt;85%</span>
              <span className="lg" style={{ background: '#ea4335' }}>Critical &lt;70%</span>
            </div>
          </div>
        )}

        <div className="row mt12 no-print">
          <button className="btn b-teal" onClick={analyze} disabled={!imgReady || busy}>{busy ? 'Analyzing…' : 'Analyze Flock'}</button>
          <button className="btn b-ghost" onClick={retake} disabled={busy || !imgReady}>Retake</button>
        </div>

        <div id="log">{logs.join('\n')}</div>
      </div>

      {qBlocked && (
        <div className="card">
          <h3>Photo quality too low — scan stopped</h3>
          {qBlocked.issues.filter((i) => i.severity === 'block').map((i, k) => (
            <div className="warning" key={k}>{i.message}</div>
          ))}
          <div className="small">Photo quality score: {qBlocked.score}/100. Fix the issues above and analyze again.</div>
        </div>
      )}

      {result && (
        <div className="card">
          <h3>Results
            <span className="hright">
              <span className="chip purple">{result.engine}</span>
              {result.rSquared != null && <span className="chip blue">R² {result.rSquared}</span>}
              {result.showKg === false && <span className="chip amber">demo mode — no kg</span>}
              <span className={`chip ${result.confidence === 'high' ? 'green' : result.confidence === 'medium' ? 'amber' : 'red'}`}>{result.confidence} confidence</span>
            </span>
          </h3>

          {result.showKg === false && (
            <div className="warning mt8">
              <b>{result.message || 'Calibration required. Weigh 3-5 birds first.'}</b>{' '}
              Bird counts and relative uniformity are shown — kg weights unlock with the Teach Mode card below.
            </div>
          )}

          {result.count === 0 ? (
            <div className="warning">No birds detected. Try a brighter top-down photo with clear contrast between birds and litter.</div>
          ) : (
            <>
              <div className="stats">
                <div className="stat"><div className="v">{result.count}</div><div className="l">Birds in Sample</div></div>
                <div className="stat good"><div className="v">{result.showKg === false ? '—' : result.avgWeight}</div><div className="l">Est. Avg (kg)</div></div>
                <div className="stat grey"><div className="v">{result.expectedKg}</div><div className="l">Expected (kg)</div></div>
                <div className={`stat ${result.uniformity >= 80 ? 'good' : result.uniformity >= 65 ? 'warn' : 'bad'}`}><div className="v">{result.uniformity ?? '—'}%</div><div className="l">Uniformity (±10%)</div></div>
                <div className="stat"><div className="v">{result.cvPercent ?? '—'}%</div><div className="l">CV</div></div>
                <div className="stat warn"><div className="v">{result.smallCount}</div><div className="l">Small &lt;85%</div></div>
                <div className="stat bad"><div className="v">{result.criticalCount}</div><div className="l">Critical &lt;70%</div></div>
                <div className={`stat ${riskClass}`}><div className="v">{result.riskLevel}</div><div className="l">Mortality Risk</div></div>
                <div className="stat grey"><div className="v">{result.showKg === false ? '—' : `${result.minWeight}–${result.maxWeight}`}</div><div className="l">Range (kg)</div></div>
              </div>

              <div className="note">
                <b>Recommendations</b>
                <ul style={{ marginTop: 6, paddingLeft: 20, fontSize: 12 }}>
                  {(result.recommendations || []).map((r, i) => <li key={i} style={{ marginBottom: 4 }}>{r}</li>)}
                </ul>
              </div>

              {(result.notes || []).length > 0 && (
                <div className="warning mt8">
                  <b>Method notes:</b>
                  <ul style={{ marginTop: 5, paddingLeft: 20, fontSize: 11.5 }}>
                    {result.notes.map((n, i) => <li key={i} style={{ marginBottom: 3 }}>{n}</li>)}
                  </ul>
                </div>
              )}

              {!result.saved && result.showKg !== false && (
                <div className="row mt12 no-print">
                  <button className="btn b-blue" onClick={saveTo} disabled={!flockId}>Save to Flock</button>
                  {!flockId && <span className="muted">Select a flock above to save this analysis</span>}
                </div>
              )}
              {result.saved && <div className="successbox mt8">Saved to database — visible on the flock page and dashboard.</div>}
              {result.showKg !== false && (
                <div className="row mt8 no-print">
                  <button className="btn b-green sm" onClick={contributeSample}>✓ Weights verified — contribute to training</button>
                  {contribMsg && <span className="muted" style={{ alignSelf: 'center' }}>{contribMsg}</span>}
                </div>
              )}
            </>
          )}
        </div>
      )}

      {result && result.birds?.length > 0 && flockId && (
        <div className="card">
          <h3>Teach Mode — calibrate this flock <span className="chip grey">weigh 3-5 birds on a scale</span></h3>
          <p className="muted" style={{ fontSize: 12 }}>
            Weigh the same birds on a scale (kg), enter each weight against its detected bird below, and save.
            Keep the camera distance similar between calibration and scans. One calibration per flock —
            re-calibrate anytime; the new fit replaces the old one.
          </p>
          <div className="tblwrap">
            <table className="tbl">
              <thead><tr><th>Bird</th><th>Detected area (px)</th><th>Scale weight (kg)</th></tr></thead>
              <tbody>
                {calBirds.map((b) => (
                  <tr key={b.id}>
                    <td>{b.id}</td>
                    <td>{b.areaPx}</td>
                    <td>
                      <input
                        type="number" step="0.01" min="0.1" max="10" style={{ width: 110 }}
                        placeholder="e.g. 1.35"
                        value={calWeights[b.id] || ''}
                        onChange={(e) => setCalWeights({ ...calWeights, [b.id]: e.target.value })}
                      />
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <div className="row mt8 no-print">
            <button className="btn b-teal sm" onClick={submitCalibration} disabled={calBusy}>
              {calBusy ? 'Saving calibration…' : 'Save calibration'}
            </button>
            {calMsg && <span className="muted" style={{ alignSelf: 'center' }}>{calMsg}</span>}
          </div>
        </div>
      )}

      <div className="card warning">
        <h3>Important — How this works</h3>
        <p style={{ fontSize: 12, lineHeight: 1.7 }}>
          <b>What this app does:</b><br />
          ✓ Counts birds in the photo sample (area-based segmentation)<br />
          ✓ Estimates relative bird sizes and anchors them to the official breed growth curve (Cobb 430 Y / Ross 308)<br />
          ✓ Flags underweight birds (&lt;85% and &lt;70% of expected) with uniformity % and mortality-risk assessment<br />
          ✓ Stores every analysis against a flock for trend tracking<br /><br />
          <b>What it does NOT do:</b><br />
          ✗ Weigh individual birds precisely (that needs a trained YOLOv8-seg model on your Oracle VPS — see Settings → AI Engine)<br />
          ✗ Replace manual sample weighing for final harvest decisions<br />
          ✗ Use the external engine until you configure an endpoint in Settings<br /><br />
          <b>Best photo tips:</b> top-down angle, even lighting, avoid bird overlap, include 20-50 birds in frame.
        </p>
      </div>
    </>
  );
}
