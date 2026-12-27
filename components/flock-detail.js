'use client';

import { useState } from 'react';
import { useRouter } from 'next/navigation';
import { flockDayNumber } from '@/lib/format';
import { useToast } from '@/components/toast';

export function EntryForm({ flockId, startDate }) {
  const router = useRouter();
  const { show, toast } = useToast();
  const today = new Date().toISOString().slice(0, 10);
  const [form, setForm] = useState({ date: today, mortality: '', feedKg: '', waterL: '', avgWeight: '', minWeight: '', maxWeight: '', tempC: '', notes: '' });
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const set = (k) => (e) => setForm({ ...form, [k]: e.target.value });
  const dayNo = flockDayNumber(startDate, form.date);

  async function submit(e) {
    e.preventDefault();
    setBusy(true); setErr('');
    const res = await fetch(`/api/flocks/${flockId}/entries`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(form) });
    const data = await res.json().catch(() => ({})); // audit F-14: non-JSON 500 must not leave the button stuck
    setBusy(false);
    if (!res.ok) return setErr(data.error || 'Failed to save entry');
    setForm({ date: today, mortality: '', feedKg: '', waterL: '', avgWeight: '', minWeight: '', maxWeight: '', tempC: '', notes: '' });
    show(`Day ${dayNo} entry saved`);
    router.refresh();
  }

  return (
    <form onSubmit={submit}>
      <div className="row">
        <div className="field"><label>Date</label><input type="date" value={form.date} onChange={set('date')} required /></div>
        <div className="field"><label>Mortality (birds)</label><input type="number" min="0" value={form.mortality} onChange={set('mortality')} placeholder="0" /></div>
        <div className="field"><label>Feed used (kg)</label><input type="number" min="0" step="0.1" value={form.feedKg} onChange={set('feedKg')} placeholder="e.g. 420" /></div>
        <div className="field"><label>Water (L)</label><input type="number" min="0" step="1" value={form.waterL} onChange={set('waterL')} placeholder="optional" /></div>
        <div className="field"><label>Sample avg (kg)</label><input type="number" min="0" step="0.01" value={form.avgWeight} onChange={set('avgWeight')} placeholder="manual weighing" /></div>
        <div className="field"><label>Min (kg)</label><input type="number" min="0" step="0.01" value={form.minWeight} onChange={set('minWeight')} /></div>
        <div className="field"><label>Max (kg)</label><input type="number" min="0" step="0.01" value={form.maxWeight} onChange={set('maxWeight')} /></div>
        <div className="field"><label>Temp °C</label><input type="number" step="0.1" value={form.tempC} onChange={set('tempC')} /></div>
        <div className="field" style={{ flex: 2, minWidth: 150 }}><label>Notes</label><input value={form.notes} onChange={set('notes')} placeholder="optional" /></div>
      </div>
      <p className="muted mt8">This will be recorded as <b>Day {dayNo}</b>.</p>
      <button className="btn b-green mt8" disabled={busy}>{busy ? 'Saving…' : 'Save Daily Entry'}</button>
      {err && <p className="muted" style={{ color: '#d93025', marginTop: 8 }}>{err}</p>}
      {toast}
    </form>
  );
}

export function DeleteEntry({ id }) {
  const router = useRouter();
  async function del() {
    if (!confirm('Delete this entry?')) return;
    await fetch(`/api/entries/${id}`, { method: 'DELETE' });
    router.refresh();
  }
  return <button className="btn b-ghost sm" onClick={del} title="Delete entry">✕</button>;
}

export function VaccineToggle({ task }) {
  const router = useRouter();
  const { show, toast } = useToast();
  const [busy, setBusy] = useState(false);
  async function setStatus(status) {
    setBusy(true);
    await fetch(`/api/vaccines/${task.id}`, { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ status }) });
    setBusy(false);
    show(status === 'DONE' ? `${task.vaccine} marked done` : `${task.vaccine} → ${status.toLowerCase()}`);
    router.refresh();
  }
  if (task.status === 'DONE') return <button className="btn b-ghost sm" onClick={() => setStatus('PENDING')} disabled={busy}>Undo</button>;
  return (
    <span style={{ display: 'inline-flex', gap: 6 }}>
      <button className="btn b-green sm" onClick={() => setStatus('DONE')} disabled={busy}>Done</button>
      <button className="btn b-ghost sm" onClick={() => setStatus('SKIPPED')} disabled={busy}>Skip</button>
      {toast}
    </span>
  );
}

export function FlockActions({ flockId, status }) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState('');

  async function patch(body) {
    setBusy(true);
    const res = await fetch(`/api/flocks/${flockId}`, { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
    const data = await res.json().catch(() => ({}));
    setBusy(false);
    if (!res.ok) show(data.error || 'Update failed — try again'); // audit F-09: silent failures
    router.refresh();
  }
  async function regen(keepDone) {
    if (!confirm(keepDone ? 'Regenerate schedule (keep completed tasks)?' : 'Reset the whole vaccination schedule?')) return;
    setBusy(true);
    // Audit F-03: the server reads keepDone from the JSON body — the old code
    // sent it as a query param, so "keep completed" silently DELETED them.
    const res = await fetch(`/api/flocks/${flockId}/vaccines`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ mode: 'TEMPLATE', program: 'standard', keepDone }),
    });
    const data = await res.json().catch(() => ({}));
    setBusy(false);
    if (res.ok) setMsg(`Schedule ready (${data.tasks?.length ?? 0} tasks).`);
    else setMsg(data.error || 'Could not regenerate the schedule.');
    router.refresh();
  }
  async function del() {
    if (!confirm('Delete this flock and ALL its records? This cannot be undone.')) return;
    setBusy(true);
    const res = await fetch(`/api/flocks/${flockId}`, { method: 'DELETE' });
    const data = await res.json().catch(() => ({}));
    setBusy(false);
    if (!res.ok) {
      show(data.error || 'Delete failed — try again'); // audit F-09: don't navigate away on failure
      return;
    }
    router.push('/flocks');
  }

  return (
    <div className="row no-print">
      {status === 'ACTIVE'
        ? <button className="btn b-amber sm" onClick={() => patch({ status: 'COMPLETED' })} disabled={busy}>Mark Completed</button>
        : <button className="btn b-green sm" onClick={() => patch({ status: 'ACTIVE' })} disabled={busy}>Reopen Flock</button>}
      <button className="btn b-ghost sm" onClick={() => regen(true)} disabled={busy}>Regenerate Vaccines</button>
      <button className="btn b-ghost sm" onClick={del} disabled={busy}>Delete Flock</button>
      {msg && <span className="muted">{msg}</span>}
    </div>
  );
}
