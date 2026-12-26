'use client';

import { useState } from 'react';
import { useRouter } from 'next/navigation';

export function TeamAdd({ disabled, limit }) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [form, setForm] = useState({ name: '', email: '', password: '', phone: '', role: 'FARMER' });
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const set = (k) => (e) => setForm({ ...form, [k]: e.target.value });

  async function submit(e) {
    e.preventDefault();
    setBusy(true); setErr('');
    const res = await fetch('/api/team', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(form) });
    const data = await res.json().catch(() => ({}));
    setBusy(false);
    if (!res.ok) return setErr(data.error || 'Failed to add member');
    setOpen(false);
    setForm({ name: '', email: '', password: '', phone: '', role: 'FARMER' });
    router.refresh();
  }

  if (!open) {
    return (
      <button className="btn b-blue sm" onClick={() => setOpen(true)} disabled={disabled}>
        + Add Team Member{limit ? ` (${limit})` : ''}
      </button>
    );
  }
  return (
    <form onSubmit={submit} style={{ minWidth: 260, flex: 2 }}>
      <div className="row">
        <div className="field"><label>Name</label><input value={form.name} onChange={set('name')} required /></div>
        <div className="field"><label>Email</label><input type="email" value={form.email} onChange={set('email')} required /></div>
        <div className="field"><label>Temp password</label><input value={form.password} onChange={set('password')} required placeholder="min 6 chars" /></div>
        <div className="field"><label>Role</label>
          <select value={form.role} onChange={set('role')}>
            <option value="FARMER">Farmer (worker)</option>
            <option value="FARM_ADMIN">Farm Admin</option>
          </select>
        </div>
        <div style={{ display: 'flex', gap: 6 }}>
          <button className="btn b-green" disabled={busy}>{busy ? '…' : 'Add'}</button>
          <button type="button" className="btn b-ghost" onClick={() => setOpen(false)}>Cancel</button>
        </div>
      </div>
      {err && <p className="muted" style={{ color: '#d93025', marginTop: 6 }}>{err}</p>}
    </form>
  );
}

export function TeamActions({ id, active }) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  async function toggle() {
    setBusy(true);
    await fetch('/api/team', { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ id, active: !active }) });
    setBusy(false);
    router.refresh();
  }
  async function remove() {
    if (!confirm('Remove this team member? Their login will be deleted.')) return;
    setBusy(true);
    const res = await fetch(`/api/team?id=${id}`, { method: 'DELETE' });
    setBusy(false);
    if (!res.ok) {
      const data = await res.json().catch(() => ({}));
      alert(data.error || 'Failed to remove');
      return;
    }
    router.refresh();
  }
  return (
    <span style={{ display: 'inline-flex', gap: 6 }}>
      <button className="btn b-ghost sm" onClick={toggle} disabled={busy}>{active ? 'Deactivate' : 'Activate'}</button>
      <button className="btn b-red sm" onClick={remove} disabled={busy}>Remove</button>
    </span>
  );
}
