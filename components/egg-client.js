'use client';

import { useState } from 'react';
import { useRouter } from 'next/navigation';
import { useToast } from '@/components/toast';

export function EggForm() {
  const router = useRouter();
  const { show, toast } = useToast();
  const today = new Date().toISOString().slice(0, 10);
  const [form, setForm] = useState({ date: today, collected: '', broken: '', small: '', medium: '', large: '', xl: '', notes: '' });
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const set = (k) => (e) => setForm({ ...form, [k]: e.target.value });

  async function submit(e) {
    e.preventDefault();
    setBusy(true); setErr('');
    const res = await fetch('/api/eggs', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(form) });
    const data = await res.json().catch(() => ({}));
    setBusy(false);
    if (!res.ok) return setErr(data.error || 'Failed to save');
    setForm({ date: today, collected: '', broken: '', small: '', medium: '', large: '', xl: '', notes: '' });
    show('Egg record saved');
    router.refresh();
  }

  return (
    <form onSubmit={submit}>
      <div className="row">
        <div className="field"><label>Date</label><input type="date" value={form.date} onChange={set('date')} required /></div>
        <div className="field"><label>Collected</label><input type="number" min="0" value={form.collected} onChange={set('collected')} placeholder="e.g. 1180" required /></div>
        <div className="field"><label>Broken / cracks</label><input type="number" min="0" value={form.broken} onChange={set('broken')} placeholder="0" /></div>
      </div>
      <div className="row mt8">
        <div className="field"><label>Small</label><input type="number" min="0" value={form.small} onChange={set('small')} placeholder="0" /></div>
        <div className="field"><label>Medium</label><input type="number" min="0" value={form.medium} onChange={set('medium')} placeholder="0" /></div>
        <div className="field"><label>Large</label><input type="number" min="0" value={form.large} onChange={set('large')} placeholder="0" /></div>
        <div className="field"><label>X-Large</label><input type="number" min="0" value={form.xl} onChange={set('xl')} placeholder="0" /></div>
        <div className="field" style={{ flex: 2 }}><label>Notes</label><input value={form.notes} onChange={set('notes')} placeholder="optional" /></div>
      </div>
      <button className="btn b-green mt8" disabled={busy}>{busy ? 'Saving…' : 'Save Egg Record'}</button>
      {err && <p className="muted" style={{ color: '#d93025', marginTop: 8 }}>{err}</p>}
      {toast}
    </form>
  );
}

export function EggDelete({ id }) {
  const router = useRouter();
  async function del() {
    if (!confirm('Delete this egg record?')) return;
    await fetch(`/api/eggs/${id}`, { method: 'DELETE' });
    router.refresh();
  }
  return <button className="btn b-ghost sm" onClick={del} title="Delete egg record" aria-label="Delete egg record">✕</button>;
}
