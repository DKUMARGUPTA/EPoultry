'use client';

import { useState } from 'react';
import { useRouter } from 'next/navigation';
import { useToast } from '@/components/toast';
import { VACCINE_METHODS } from '@/lib/vaccine';

const MODE_LABEL = { TEMPLATE: 'Standard template', CUSTOM: 'Custom program', NONE: 'No vaccination — biosecurity only' };

/**
 * Program switcher — farms differ: some run the full template, some a minimal
 * ND+IBD core, some build their own, some don't vaccinate at all.
 */
export function VaccineProgramBar({ flockId, mode, taskCount }) {
  const router = useRouter();
  const { show, toast } = useToast();
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');

  async function setProgram(body, confirmMsg) {
    if (confirmMsg && !confirm(confirmMsg)) return;
    setBusy(true); setErr('');
    const res = await fetch(`/api/flocks/${flockId}/vaccines`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
    const data = await res.json().catch(() => ({}));
    setBusy(false);
    if (!res.ok) return setErr(data.error || 'Failed to update program');
    show(body.mode === 'NONE' ? 'Biosecurity-only mode set' : `Program set (${data.tasks?.length ?? 0} doses)`);
    router.refresh();
  }

  const hasTasks = taskCount > 0;

  return (
    <div className="no-print" style={{ marginTop: 8 }}>
      <div className="row" style={{ flexWrap: 'wrap', gap: 8, alignItems: 'center' }}>
        <span className="chip blue">{MODE_LABEL[mode] || mode}</span>
        <span className="muted" style={{ fontSize: 12 }}>Switch to:</span>
        <button className="btn b-ghost sm" disabled={busy} onClick={() => setProgram({ mode: 'TEMPLATE', program: 'standard', keepDone: hasTasks }, hasTasks ? 'Apply the FULL standard program? Completed doses are kept.' : null)}>Full program</button>
        <button className="btn b-ghost sm" disabled={busy} onClick={() => setProgram({ mode: 'TEMPLATE', program: 'minimal', keepDone: hasTasks }, hasTasks ? 'Apply the MINIMAL program (ND + IBD core)? Completed doses are kept.' : null)}>Minimal (ND+IBD)</button>
        <button className="btn b-ghost sm" disabled={busy} onClick={() => setProgram({ mode: 'CUSTOM', tasks: [{ dayNumber: 7, vaccine: 'IBD / Gumboro (first dose)', method: 'Drinking water', dose: '1 dose per bird', notes: 'Withhold water 2 hrs before' }], }, 'Start a CUSTOM program with one starter dose (day-7 Gumboro)? You can add/edit doses below after this.')}>Custom…</button>
        {mode !== 'NONE' && (
          <button className="btn b-red sm" disabled={busy} onClick={() => setProgram({ mode: 'NONE' }, 'Set this flock to NO vaccination? All vaccine tasks will be removed and the app will give daily biosecurity guidance instead.')}>No vaccination</button>
        )}
        {mode === 'NONE' && (
          <button className="btn b-green sm" disabled={busy} onClick={() => setProgram({ mode: 'TEMPLATE', program: 'standard' }, 'Restore the standard vaccination program for this flock?')}>Restore vaccination</button>
        )}
      </div>
      {err && <p className="muted" style={{ color: '#d93025', marginTop: 6 }}>{err}</p>}
      {toast}
    </div>
  );
}

/** Inline "add dose" form for custom programs. */
export function AddVaccineForm({ flockId }) {
  const router = useRouter();
  const { show, toast } = useToast();
  const [form, setForm] = useState({ dayNumber: '', vaccine: '', method: 'Drinking water', dose: '', notes: '' });
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const set = (k) => (e) => setForm({ ...form, [k]: e.target.value });

  async function submit(e) {
    e.preventDefault();
    setBusy(true); setErr('');
    const res = await fetch('/api/vaccines', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ ...form, flockId }) });
    const data = await res.json().catch(() => ({}));
    setBusy(false);
    if (!res.ok) return setErr(data.error || 'Failed to add dose');
    setForm({ dayNumber: '', vaccine: '', method: 'Drinking water', dose: '', notes: '' });
    show('Dose added to program');
    router.refresh();
  }

  return (
    <form onSubmit={submit} className="no-print" style={{ marginTop: 8, border: '1px dashed var(--border)', borderRadius: 10, padding: '8px 10px', background: '#f8f9fa' }}>
      <div className="row" style={{ gap: 6, flexWrap: 'wrap', alignItems: 'center' }}>
        <input type="number" min="1" max="90" placeholder="Day" value={form.dayNumber} onChange={set('dayNumber')} required style={{ width: 70 }} />
        <input type="text" placeholder="Vaccine (e.g. ND Lasota)" value={form.vaccine} onChange={set('vaccine')} required style={{ width: 200 }} />
        <select value={form.method} onChange={set('method')} style={{ width: 140 }}>
          {VACCINE_METHODS.map((m) => <option key={m} value={m}>{m}</option>)}
        </select>
        <input type="text" placeholder="Dose (optional)" value={form.dose} onChange={set('dose')} style={{ width: 150 }} />
        <input type="text" placeholder="Note (optional)" value={form.notes} onChange={set('notes')} style={{ flex: 1, minWidth: 130 }} />
        <button className="btn b-blue sm" disabled={busy}>{busy ? 'Adding…' : '+ Add Dose'}</button>
      </div>
      {err && <p className="muted" style={{ color: '#d93025', marginTop: 6 }}>{err}</p>}
      {toast}
    </form>
  );
}

/** Per-row actions: done, skip with reason, edit, delete. */
export function VaccineRowActions({ task }) {
  const router = useRouter();
  const { show, toast } = useToast();
  const [busy, setBusy] = useState(false);
  const [editing, setEditing] = useState(false);
  const [form, setForm] = useState({ dayNumber: task.dayNumber, vaccine: task.vaccine, method: task.method, dose: task.dose || '', notes: task.notes || '' });
  const set = (k) => (e) => setForm({ ...form, [k]: e.target.value });

  async function patch(body, okMsg) {
    setBusy(true);
    const res = await fetch(`/api/vaccines/${task.id}`, { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
    setBusy(false);
    const data = await res.json().catch(() => ({}));
    if (!res.ok) { show(data.error || 'Update failed'); return; }
    show(okMsg);
    setEditing(false);
    router.refresh();
  }

  function skip() {
    const reason = window.prompt(`Reason for skipping "${task.vaccine}"?\n(e.g. vet advice, low-risk area, hatchery covered it)`, task.skippedReason || '');
    if (reason === null) return;
    patch({ status: 'SKIPPED', skippedReason: reason }, 'Dose skipped — biosecurity reminders will stay active');
  }

  async function edit(e) {
    e.preventDefault();
    patch({ ...form, dayNumber: parseInt(form.dayNumber) }, 'Dose updated');
  }

  async function del() {
    if (!confirm(`Remove "${task.vaccine}" (day ${task.dayNumber}) from the program?`)) return;
    setBusy(true);
    await fetch(`/api/vaccines/${task.id}`, { method: 'DELETE' });
    setBusy(false);
    show('Dose removed');
    router.refresh();
  }

  if (editing) {
    return (
      <form onSubmit={edit} className="no-print" style={{ display: 'flex', gap: 6, flexWrap: 'wrap', alignItems: 'center' }}>
        <input type="number" min="1" max="90" value={form.dayNumber} onChange={set('dayNumber')} style={{ width: 62 }} required />
        <input type="text" value={form.vaccine} onChange={set('vaccine')} style={{ width: 170 }} required />
        <select value={form.method} onChange={set('method')} style={{ width: 120 }}>
          {VACCINE_METHODS.map((m) => <option key={m} value={m}>{m}</option>)}
        </select>
        <input type="text" value={form.dose} onChange={set('dose')} placeholder="dose" style={{ width: 120 }} />
        <input type="text" value={form.notes} onChange={set('notes')} placeholder="note" style={{ width: 130 }} />
        <button className="btn b-green sm" disabled={busy}>Save</button>
        <button type="button" className="btn b-ghost sm" onClick={() => setEditing(false)}>Cancel</button>
        {toast}
      </form>
    );
  }

  return (
    <span style={{ display: 'inline-flex', gap: 6, flexWrap: 'wrap' }}>
      {task.status !== 'DONE' && <button className="btn b-green sm" onClick={() => patch({ status: 'DONE' }, `${task.vaccine} marked done`)} disabled={busy}>Done</button>}
      {task.status !== 'SKIPPED' && <button className="btn b-ghost sm" onClick={skip} disabled={busy} title="Skip with reason">Skip</button>}
      {task.status === 'SKIPPED' && <button className="btn b-ghost sm" onClick={() => patch({ status: 'PENDING' }, 'Back to pending')} disabled={busy}>Restore</button>}
      <button className="btn b-ghost sm" onClick={() => setEditing(true)} disabled={busy}>Edit</button>
      <button className="btn b-ghost sm" onClick={del} disabled={busy} title="Delete dose">✕</button>
      {toast}
    </span>
  );
}
