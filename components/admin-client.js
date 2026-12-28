'use client';

import { useState } from 'react';
import { ResetPasswordButton } from '@/components/team-client';
import { useRouter } from 'next/navigation';
import { PLANS } from '@/lib/plans';

export function FarmPlanSelect({ id, plan }) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [value, setValue] = useState(plan);

  async function change(next) {
    setValue(next);
    if (next === plan) return;
    setBusy(true);
    const res = await fetch('/api/admin/farms', { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ id, plan: next }) });
    setBusy(false);
    if (!res.ok) {
      setValue(plan);
      const data = await res.json().catch(() => ({}));
      alert(data.error || 'Plan change failed');
      return;
    }
    router.refresh();
  }

  return (
    <select value={value} onChange={(e) => change(e.target.value)} disabled={busy} style={{ padding: '6px 9px', borderRadius: 8, border: '1.5px solid #dadce0', fontSize: 12, fontWeight: 700 }}>
      {Object.keys(PLANS).map((k) => <option key={k} value={k}>{PLANS[k].name}</option>)}
    </select>
  );
}

export function UserAdminActions({ id, name, role, active }) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);

  async function patch(body) {
    setBusy(true);
    const res = await fetch('/api/team', { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ id, ...body }) });
    setBusy(false);
    if (!res.ok) {
      const data = await res.json().catch(() => ({}));
      alert(data.error || 'Update failed');
      return;
    }
    router.refresh();
  }

  async function remove() {
    if (!confirm('Delete this user permanently?')) return;
    setBusy(true);
    const res = await fetch(`/api/team?id=${id}`, { method: 'DELETE' });
    setBusy(false);
    if (!res.ok) {
      const data = await res.json().catch(() => ({}));
      alert(data.error || 'Delete failed');
      return;
    }
    router.refresh();
  }

  return (
    <span style={{ display: 'inline-flex', gap: 6 }}>
      <select value={role} onChange={(e) => patch({ role: e.target.value })} disabled={busy} style={{ padding: '5px 8px', borderRadius: 8, border: '1.5px solid #dadce0', fontSize: 11 }}>
        <option value="SUPER_ADMIN">Super Admin</option>
        <option value="FARM_ADMIN">Farm Admin</option>
        <option value="FARMER">Farmer</option>
      </select>
      <button className="btn b-ghost sm" onClick={() => patch({ active: !active })} disabled={busy}>{active ? 'Disable' : 'Enable'}</button>
      <ResetPasswordButton id={id} name={name} />
      <button className="btn b-red sm" onClick={remove} disabled={busy} title="Remove member" aria-label="Remove team member">✕</button>
    </span>
  );
}
