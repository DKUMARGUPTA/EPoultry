'use client';

import { useState } from 'react';
import { useRouter } from 'next/navigation';
import { useEffect } from 'react';

export default function SettingsClient({ initial, role = 'FARM_ADMIN' }) {
  const router = useRouter();
  const isSuperAdmin = role === 'SUPER_ADMIN';
  const [form, setForm] = useState({
    aiProvider: initial.aiProvider || 'builtin',
    aiEndpoint: initial.aiEndpoint || '',
    aiModel: initial.aiModel || '',
    aiTimeoutMs: initial.aiTimeoutMs || '15000',
    aiFecalEndpoint: initial.aiFecalEndpoint || '',
    aiAudioEndpoint: initial.aiAudioEndpoint || '',
    farmCity: initial.farmCity || '',
    farmLat: initial.farmLat || '',
    farmLon: initial.farmLon || '',
  });
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState('');
  const [testMsg, setTestMsg] = useState(null);
  const [flywheel, setFlywheel] = useState(null);
  const set = (k) => (e) => setForm({ ...form, [k]: e.target.value });

  useEffect(() => {
    fetch('/api/training-samples').then((r) => r.json()).then(setFlywheel).catch(() => {});
  }, []);

  async function useMyLocation() {
    if (!navigator.geolocation) { setMsg('Geolocation not available — enter coordinates manually.'); return; }
    setMsg('Detecting location…');
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        setForm((f) => ({ ...f, farmLat: pos.coords.latitude.toFixed(4), farmLon: pos.coords.longitude.toFixed(4) }));
        setMsg('Coordinates filled — press Save Settings.');
      },
      () => setMsg('Location permission denied — enter city or coordinates manually.'),
      { timeout: 10000 },
    );
  }

  async function save() {
    setBusy(true); setMsg('');
    // Only send keys this role is allowed to write — the server enforces the
    // same split (platform AI keys = SUPER_ADMIN, farm keys = FARM_ADMIN).
    // Audit F-06: a farmless SUPER_ADMIN previously sent farm keys too and the
    // server 400'd the whole save — AI settings could never be stored.
    const payload = isSuperAdmin
      ? {
          aiProvider: form.aiProvider, aiEndpoint: form.aiEndpoint, aiModel: form.aiModel,
          aiTimeoutMs: form.aiTimeoutMs, aiFecalEndpoint: form.aiFecalEndpoint, aiAudioEndpoint: form.aiAudioEndpoint,
        }
      : { farmCity: form.farmCity, farmLat: form.farmLat, farmLon: form.farmLon };
    const res = await fetch('/api/settings', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(payload) });
    const data = await res.json().catch(() => ({}));
    setBusy(false);
    setMsg(res.ok ? 'Settings saved.' : (data.error || 'Save failed.'));
    router.refresh();
  }

  async function test() {
    setTestMsg({ ok: null, message: 'Testing…' });
    try {
      const res = await fetch('/api/settings/test', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ endpoint: form.aiEndpoint }) });
      const data = await res.json().catch(() => ({ ok: false, message: 'Unexpected server response' }));
      setTestMsg(data);
    } catch {
      setTestMsg({ ok: false, message: 'Network error — try again.' });
    }
  }

  async function contribute() {
    const count = prompt('How many birds did you count in the last photo?', '');
    const weight = prompt('Verified average weight (kg)?', '');
    if (!count || !weight) return;
    const res = await fetch('/api/training-samples', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ birdCount: count, avgWeight: weight, source: 'manual' }),
    });
    const data = await res.json();
    if (res.ok) {
      setFlywheel((f) => ({ ...f, count: data.count }));
      setMsg(`Thanks! Sample contributed — dataset now has ${data.count} verified pairs.`);
    } else {
      setMsg(data.error || 'Contribution failed — please log in first.');
    }
  }

  return (
    <>
      {isSuperAdmin ? (
      <div className="card">
        <h3>AI Inference Engine <span className="chip purple">platform admin only</span></h3>
        <div className="row" style={{ marginBottom: 4 }}>
          <div className="field" style={{ flex: 2 }}>
            <label>Provider</label>
            <select value={form.aiProvider} onChange={set('aiProvider')}>
              <option value="builtin">Built-in heuristic (canvas CV + growth curves) — default</option>
              <option value="external">Custom external endpoint (YOLO / FastAPI / Roboflow)</option>
            </select>
          </div>
          <div className="field"><label>Timeout (ms)</label><input type="number" value={form.aiTimeoutMs} onChange={set('aiTimeoutMs')} /></div>
        </div>
        <div className="row">
          <div className="field" style={{ flex: 2 }}>
            <label>Weight engine endpoint URL (POST)</label>
            <input value={form.aiEndpoint} onChange={set('aiEndpoint')} placeholder="https://your-oracle-vps:8000/api/v1/estimate-weight" />
          </div>
          <div className="field"><label>Model name (informational)</label><input value={form.aiModel} onChange={set('aiModel')} placeholder="yolov8n-taulcam-v1" /></div>
        </div>
        <div className="row mt8">
          <div className="field" style={{ flex: 2 }}>
            <label>Poop Scan external endpoint (optional CNN classifier)</label>
            <input value={form.aiFecalEndpoint} onChange={set('aiFecalEndpoint')} placeholder="https://your-vps:8000/api/v1/classify-fecal" />
          </div>
          <div className="field" style={{ flex: 2 }}>
            <label>Audio external endpoint (optional)</label>
            <input value={form.aiAudioEndpoint} onChange={set('aiAudioEndpoint')} placeholder="https://your-vps:8000/api/v1/score-audio" />
          </div>
        </div>
        <div className="note mt8" style={{ fontSize: 11.5 }}>
          <b>Bundled engine (zero setup):</b> this repo ships <code className="inline">engine-service/</code> — a FastAPI + Ultralytics
          YOLO service that already speaks the contract below. Run it, then paste <code className="inline">http://127.0.0.1:8001/analyze</code> above
          and switch the provider to <i>Custom external endpoint</i>:
          <pre className="mono" style={{ margin: '6px 0', whiteSpace: 'pre-wrap' }}>{`pip install ultralytics fastapi uvicorn
cd engine-service && uvicorn server:app --host 127.0.0.1 --port 8001`}</pre>
          It auto-detects a chicken-trained <code className="inline">best.pt</code> placed next to <code className="inline">server.py</code>;
          otherwise it falls back to COCO yolov8x (bird class). On a VPS run the same service and use its public URL.
        </div>
        <div className="row mt12">
          <button className="btn b-blue" onClick={save} disabled={busy}>{busy ? 'Saving…' : 'Save Settings'}</button>
          <button className="btn b-ghost" onClick={test} disabled={!form.aiEndpoint}>Test Connection</button>
          {msg && <span className="muted" style={{ alignSelf: 'center' }}>{msg}</span>}
        </div>
        {testMsg && (
          <div className={testMsg.ok == null ? 'note mt8' : testMsg.ok ? 'successbox mt8' : 'warning mt8'}>
            <b>Connection test:</b> {testMsg.message}
          </div>
        )}
        <div className="note mt12" style={{ fontSize: 11.5 }}>
          <b>External weight engine contract</b> — your endpoint receives:
          <pre className="mono" style={{ margin: '6px 0', whiteSpace: 'pre-wrap' }}>{`POST <endpoint>
{ "image": "<base64 jpeg>", "mimeType": "image/jpeg",
  "params": { "breed": "Cobb430Y", "age": 25, "expectedKg": 1.25 } }`}</pre>
          and should answer:
          <pre className="mono" style={{ margin: '6px 0', whiteSpace: 'pre-wrap' }}>{`{ "birds": [ { "bbox": [x1, y1, x2, y2], "weight_kg": 1.21 }, … ] }
// or a summary: { "count": 34, "avg_kg": 1.24, "uniformity": 87.2 }`}</pre>
          Fecal/audio endpoints receive the extracted features instead of images: <code className="inline">{'{ features: {…} }'}</code> and
          answer <code className="inline">{'{ prediction, confidence }'}</code> / <code className="inline">{'{ stressScore, alertLevel }'}</code>.
          If any request fails, times out, or returns nothing, the app <b>automatically falls back</b> to the built-in engine and labels
          the result <code className="inline">builtin-fallback</code>.
        </div>
      </div>
      ) : (
        <div className="note" style={{ fontSize: 12 }}>
          <b>AI engine settings are platform-managed.</b> External inference endpoints are configured by the platform team —
          your scans run on the managed built-in engine. Farm location settings below are yours to control.
        </div>
      )}

      <div className="card">
        <h3>Farm Location — Weather Advisor</h3>
        <p className="muted" style={{ fontSize: 12, marginTop: 0 }}>
          Used by the Weather Advisor to give location-aware advisories (heat-stress THI watch, brooding checks,
          monsoon protocols) for every running batch. City name alone is enough — the app geocodes it automatically.
        </p>
        <div className="row mt8">
          <div className="field" style={{ flex: 2 }}>
            <label>Farm city / town</label>
            <input value={form.farmCity} onChange={set('farmCity')} placeholder="e.g. Namakkal, Tamil Nadu" />
          </div>
          <div className="field"><label>Latitude (optional)</label><input value={form.farmLat} onChange={set('farmLat')} placeholder="17.385" /></div>
          <div className="field"><label>Longitude (optional)</label><input value={form.farmLon} onChange={set('farmLon')} placeholder="78.4867" /></div>
          <button className="btn b-ghost" style={{ alignSelf: 'flex-end' }} onClick={useMyLocation}>Detect</button>
          {/* Audit F2: the only save button used to live in the SUPER_ADMIN AI card —
              farm users could edit location but had no way to persist it. */}
          <button className="btn b-blue" style={{ alignSelf: 'flex-end' }} onClick={save} disabled={busy}>{busy ? 'Saving…' : 'Save Settings'}</button>
        </div>
        {msg && <div className="muted mt8" style={{ fontSize: 12 }}>{msg}</div>}
      </div>

      <div className="card">
        <h3>Data Flywheel — Your Models Get Smarter With Every Photo</h3>
        <div className="flex-between">
          <div>
            <div style={{ fontSize: 30, fontWeight: 900, color: 'var(--primary)' }}>{flywheel?.count ?? '…'}</div>
            <div className="muted">verified (photo-count, confirmed-weight) pairs collected — these train the next fine-tuned EPoultry vision model.</div>
          </div>
          <button className="btn b-green" onClick={contribute}>Contribute a verified sample</button>
        </div>
        <p className="muted mt8">
          Every weight analysis where you confirm the average weight becomes a training sample. After ~2,000 pairs we fine-tune
          the regression on Indian farm conditions — accuracy improves for everyone, and Enterprise farms get private models.
        </p>
      </div>
    </>
  );
}

/** Self-service password change — requires the current password (SEC hygiene:
 * a stolen tab cannot rotate the password without knowing the existing one).
 * All other sessions are signed out on success; the current one survives. */
export function ChangePassword() {
  const [form, setForm] = useState({ currentPassword: '', newPassword: '', confirm: '' });
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState(null); // { ok, text }
  const set = (k) => (e) => setForm({ ...form, [k]: e.target.value });

  async function submit(e) {
    e.preventDefault();
    setMsg(null);
    if (form.newPassword !== form.confirm) return setMsg({ ok: false, text: 'The two new passwords do not match' });
    if (form.newPassword === form.currentPassword) return setMsg({ ok: false, text: 'New password must be different from the current one' });
    setBusy(true);
    const res = await fetch('/api/auth/change-password', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ currentPassword: form.currentPassword, newPassword: form.newPassword }),
    });
    const data = await res.json().catch(() => ({}));
    setBusy(false);
    if (!res.ok) return setMsg({ ok: false, text: data.error || 'Update failed' });
    setMsg({ ok: true, text: data.message || 'Password updated.' });
    setForm({ currentPassword: '', newPassword: '', confirm: '' });
  }

  return (
    <div className="card">
      <h3>Security — change your password</h3>
      <form onSubmit={submit}>
        <div className="row">
          <div className="field"><label>Current password</label><input type="password" value={form.currentPassword} onChange={set('currentPassword')} required autoComplete="current-password" /></div>
          <div className="field"><label>New password (min 8, letters + numbers)</label><input type="password" value={form.newPassword} onChange={set('newPassword')} required minLength={8} autoComplete="new-password" /></div>
          <div className="field"><label>Confirm new password</label><input type="password" value={form.confirm} onChange={set('confirm')} required minLength={8} autoComplete="new-password" /></div>
        </div>
        <button className="btn b-blue mt12" disabled={busy}>{busy ? 'Updating…' : 'Update password'}</button>
        {msg && <p style={{ marginTop: 10, fontSize: 12.5, fontWeight: 600, color: msg.ok ? 'var(--green-dark)' : '#d93025' }}>{msg.text}</p>}
        <p className="muted mt8">Changing the password signs out every other device — only this browser stays logged in.</p>
      </form>
    </div>
  );
}
