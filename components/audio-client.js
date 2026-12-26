'use client';

import { useRef, useState, useEffect } from 'react';
import { useRouter } from 'next/navigation';

// Compute stress features in the browser via WebAudio (any browser-decodable format).
async function computeAudioFeatures(arrayBuffer) {
  const Ctx = window.AudioContext || window.webkitAudioContext;
  const ctx = new Ctx();
  const audio = await ctx.decodeAudioData(arrayBuffer);
  const ch = audio.getChannelData(0);
  const sr = audio.sampleRate;
  const frame = Math.round(sr * 0.05); // 50 ms frames
  const nFrames = Math.floor(ch.length / frame);
  if (nFrames < 4) { ctx.close(); throw new Error('Recording too short (minimum ~1 second).'); }

  const energies = [];
  const zcrs = [];
  for (let f = 0; f < nFrames; f++) {
    let sum = 0, zc = 0;
    const s = f * frame;
    for (let i = 0; i < frame; i++) {
      const v = ch[s + i];
      sum += v * v;
      if (i > 0 && ((v >= 0 && ch[s + i - 1] < 0) || (v < 0 && ch[s + i - 1] >= 0))) zc++;
    }
    energies.push(Math.sqrt(sum / frame));
    zcrs.push(zc / frame);
  }
  const maxE = Math.max(...energies, 1e-9);
  const meanE = energies.reduce((a, b) => a + b, 0) / energies.length;
  const stdE = Math.sqrt(energies.reduce((a, b) => a + (b - meanE) ** 2, 0) / energies.length);

  // Distress squawk detection: local maxima above 45% of peak energy, min 0.4s gap
  const thr = maxE * 0.45;
  let peaks = 0;
  let lastPeak = -Infinity;
  for (let f = 1; f < energies.length - 1; f++) {
    if (energies[f] > thr && energies[f] >= energies[f - 1] && energies[f] >= energies[f + 1]) {
      const t = f * 0.05;
      if (t - lastPeak >= 0.4) { peaks++; lastPeak = t; }
    }
  }
  const durationSec = audio.duration;
  const features = {
    durationSec: +durationSec.toFixed(2),
    rms: +meanE.toFixed(4),
    rmsStd: +stdE.toFixed(4),
    peakRatio: +(energies.filter((e) => e > thr).length / energies.length).toFixed(3),
    peakRate: +((peaks / durationSec) * 60).toFixed(1),
    zcr: +(zcrs.reduce((a, b) => a + b, 0) / zcrs.length).toFixed(4),
    silenceRatio: +(energies.filter((e) => e < 0.02).length / energies.length).toFixed(3),
  };
  ctx.close();
  return features;
}

function colorFor(level) {
  return level === 'High' ? '#ea4335' : level === 'Medium' ? '#e37400' : '#34a853';
}

export default function AudioClient({ flocks }) {
  const router = useRouter();
  const fileRef = useRef(null);
  const [flockId, setFlockId] = useState('');
  const [recording, setRecording] = useState(false);
  const [seconds, setSeconds] = useState(0);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const [result, setResult] = useState(null);
  const [sourceLabel, setSourceLabel] = useState('');
  const recRef = useRef(null);
  const chunksRef = useRef([]);
  const timerRef = useRef(null);

  useEffect(() => () => clearInterval(timerRef.current), []);

  async function analyzeBuffer(buf, label) {
    setBusy(true); setErr(''); setResult(null);
    try {
      const features = await computeAudioFeatures(buf);
      const res = await fetch('/api/analyze-audio', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ features, flockId }),
      });
      const data = await res.json();
      if (!res.ok) setErr(data.error || 'Scan failed');
      else {
        setSourceLabel(label);
        setResult(data);
        router.refresh();
      }
    } catch (e) {
      setErr(e.message || 'Could not decode audio');
    }
    setBusy(false);
  }

  function startRecording() {
    setErr(''); setResult(null);
    navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: false, noiseSuppression: false } })
      .then((stream) => {
        chunksRef.current = [];
        const rec = new MediaRecorder(stream);
        recRef.current = rec;
        rec.ondataavailable = (e) => chunksRef.current.push(e.data);
        rec.onstop = async () => {
          stream.getTracks().forEach((t) => t.stop());
          clearInterval(timerRef.current);
          setRecording(false);
          const blob = new Blob(chunksRef.current, { type: rec.mimeType || 'audio/webm' });
          const buf = await blob.arrayBuffer();
          analyzeBuffer(buf, `Live recording · ${blob.size} bytes`);
        };
        rec.start();
        setRecording(true);
        setSeconds(0);
        timerRef.current = setInterval(() => setSeconds((s) => s + 1), 1000);
      })
      .catch(() => setErr('Microphone permission denied — you can also upload a recording file.'));
  }

  function stopRecording() {
    if (recRef.current && recRef.current.state !== 'inactive') recRef.current.stop();
  }

  function handleFile(file) {
    if (!file) return;
    setErr('');
    file.arrayBuffer().then((buf) => analyzeBuffer(buf, `Uploaded file · ${file.name}`));
  }

  const lvlColor = result ? colorFor(result.alertLevel) : 'var(--primary)';

  return (
    <>
      <div className="card">
        <h3>1. Record inside the shed <span className="hright">20+ seconds near the birds, idle equipment</span></h3>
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
        <div style={{ display: 'flex', gap: 12, flexWrap: 'wrap', alignItems: 'center' }}>
          {!recording ? (
            <button className="btn b-red" onClick={startRecording} disabled={busy}>Start Recording</button>
          ) : (
            <button className="btn b-green" onClick={stopRecording}>Stop ({seconds}s) — analyze</button>
          )}
          <button className="btn b-ghost" onClick={() => fileRef.current?.click()} disabled={busy || recording}>Upload audio file</button>
          <input ref={fileRef} type="file" accept="audio/*" style={{ display: 'none' }} onChange={(e) => handleFile(e.target.files?.[0])} />
          {recording && <span style={{ display: 'inline-flex', alignItems: 'center', gap: 7 }} className="muted"><span style={{ width: 10, height: 10, borderRadius: 20, background: '#ea4335', animation: 'blink 1s infinite' }} />Recording…</span>}
        </div>
        {busy && <p className="muted mt8">Analyzing sound profile…</p>}
        {err && <div className="warning mt8">{err}</div>}
        <p className="muted mt8">
          The audio never leaves your device — the browser extracts energy, burst and frequency-turbulence statistics and only
          those numbers are screened. Birds squawk louder and more often under heat stress, pain, crowding or respiratory disease.
        </p>
      </div>

      {result && (
        <div className="card">
          <h3>2. Sound health result <span className="hright">{sourceLabel}</span></h3>
          <div style={{ display: 'flex', gap: 20, flexWrap: 'wrap', alignItems: 'center' }}>
            <div style={{ textAlign: 'center', minWidth: 130 }}>
              <div style={{ fontSize: 44, fontWeight: 900, color: lvlColor }}>{result.stressScore}</div>
              <div className="muted" style={{ fontWeight: 700 }}>STRESS / 100</div>
              <div className={`chip mt8 ${result.alertLevel === 'High' ? 'red' : result.alertLevel === 'Medium' ? 'amber' : 'green'}`}>{result.alertLevel} alert</div>
            </div>
            <div style={{ flex: 1.6, minWidth: 250 }}>
              {(result.flags || []).map((fl, i) => (
                <div key={i} className="muted" style={{ marginBottom: 6, fontSize: 12.5, paddingLeft: 14, position: 'relative' }}>
                  <span style={{ position: 'absolute', left: 0, color: lvlColor }}>•</span>{fl}
                </div>
              ))}
              {result.advice && <div className="note mt8"><b>Advice:</b> {result.advice}</div>}
              {result.notes?.length ? <div className="warning mt8">{result.notes.join(' ')}</div> : null}
              <div className="muted mt8 mono">{result.saved ? 'saved to history' : ''} · engine {result.engine}</div>
            </div>
            <div style={{ flex: 1, minWidth: 190 }}>
              <table className="tbl">
                <tbody>
                  {result.stats && Object.entries(result.stats).map(([k, v]) => (
                    <tr key={k}><td className="muted mono" style={{ fontSize: 10 }}>{k}</td><td className="num"><b>{v}</b></td></tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}
    </>
  );
}
