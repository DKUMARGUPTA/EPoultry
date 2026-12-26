'use client';

import { useState } from 'react';
import { useRouter } from 'next/navigation';

export default function ShedForm({ onDone }) {
  const router = useRouter();
  const [form, setForm] = useState({ name: '', capacity: 5000, areaM2: '', notes: '' });
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');

  const set = (k) => (e) => setForm({ ...form, [k]: e.target.value });

  async function submit(e) {
    e.preventDefault();
    setBusy(true); setErr('');
    const res = await fetch('/api/sheds', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(form) });
    const data = await res.json();
    setBusy(false);
    if (!res.ok) return setErr(data.error || 'Failed to create shed');
    setForm({ name: '', capacity: 5000, areaM2: '', notes: '' });
    router.refresh();
    onDone && onDone();
  }

  return (
    <form onSubmit={submit}>
      <div className="row">
        <div className="field"><label>Shed Name</label><input value={form.name} onChange={set('name')} placeholder="e.g. Shed C" required /></div>
        <div className="field"><label>Bird Capacity</label><input type="number" value={form.capacity} onChange={set('capacity')} min="100" /></div>
        <div className="field"><label>Floor area (m²)</label><input type="number" value={form.areaM2} onChange={set('areaM2')} min="1" placeholder="e.g. 450" /></div>
        <div className="field" style={{ flex: 2, minWidth: 160 }}><label>Notes (optional)</label><input value={form.notes} onChange={set('notes')} placeholder="Fans, coolers, feeders…" /></div>
        <button className="btn b-blue" disabled={busy}>{busy ? 'Saving…' : 'Add Shed'}</button>
      </div>
      {form.areaM2 && Number(form.capacity) > 0 && (
        <p className="muted mt8">Planned density: <b>{(Number(form.capacity) / Number(form.areaM2)).toFixed(1)} birds/m²</b> — 10-14 birds/m² is the healthy broiler range (lower in hot climates).</p>
      )}
      {err && <p className="muted" style={{ color: '#d93025', marginTop: 8 }}>{err}</p>}
    </form>
  );
}

export function DeleteShed({ id }) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  async function del() {
    if (!confirm('Delete this shed?')) return;
    setBusy(true);
    const res = await fetch(`/api/sheds/${id}`, { method: 'DELETE' });
    const data = await res.json().catch(() => ({}));
    setBusy(false);
    if (!res.ok) return alert(data.error || 'Delete failed');
    router.refresh();
  }
  return <button className="btn b-ghost sm" onClick={del} disabled={busy}>Delete</button>;
}
