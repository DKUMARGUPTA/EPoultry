'use client';

import { useState } from 'react';
import { useRouter } from 'next/navigation';
import { BREEDS, getExpectedWeight } from '@/lib/growth';

export default function FlockForm({ sheds }) {
  const router = useRouter();
  const [form, setForm] = useState({
    breed: 'Cobb430Y',
    startDate: new Date().toISOString().slice(0, 10),
    chickCount: 5000,
    chickCost: 38,
    shedId: '',
    notes: '',
  });
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');

  const set = (k) => (e) => setForm({ ...form, [k]: e.target.value });
  const ageToday = Math.max(1, Math.floor((Date.now() - new Date(form.startDate).setHours(0, 0, 0, 0)) / 86400000) + 1);
  const expected = getExpectedWeight(form.breed, ageToday);

  async function submit(e) {
    e.preventDefault();
    setBusy(true); setErr('');
    const res = await fetch('/api/flocks', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(form) });
    const data = await res.json();
    setBusy(false);
    if (!res.ok) return setErr(data.error || 'Failed to create flock');
    router.push(`/flocks/${data.id}`);
  }

  return (
    <form onSubmit={submit}>
      <div className="row">
        <div className="field">
          <label>Breed</label>
          <select value={form.breed} onChange={set('breed')}>
            {Object.values(BREEDS).map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}
          </select>
        </div>
        <div className="field"><label>Start Date (day 1)</label><input type="date" value={form.startDate} onChange={set('startDate')} required /></div>
        <div className="field"><label>Chicks Placed</label><input type="number" value={form.chickCount} onChange={set('chickCount')} min="100" required /></div>
        <div className="field"><label>Chick Cost ₹/bird</label><input type="number" value={form.chickCost} onChange={set('chickCost')} step="0.5" /></div>
        <div className="field">
          <label>Shed</label>
          <select value={form.shedId} onChange={set('shedId')}>
            <option value="">— none —</option>
            {sheds.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
          </select>
        </div>
      </div>
      <p className="muted mt8">
        Day {ageToday} today · expected avg weight from curve: <b>{expected.mixed} kg</b>{expected.estimated ? ' (interpolated)' : ''} — vaccination schedule will be created automatically.
      </p>
      <button className="btn b-blue mt12" disabled={busy}>{busy ? 'Creating…' : 'Create Flock'}</button>
      {err && <p className="muted" style={{ color: '#d93025', marginTop: 8 }}>{err}</p>}
    </form>
  );
}
