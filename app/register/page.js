'use client';

import { useState, useEffect } from 'react';
import { useRouter } from 'next/navigation';
import Link from 'next/link';
import { IcBird } from '@/components/icons';

export default function RegisterPage() {
  const router = useRouter();
  const [form, setForm] = useState({ farmName: '', name: '', email: '', phone: '', city: '', password: '' });
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const set = (k) => (e) => setForm({ ...form, [k]: e.target.value });

  useEffect(() => {
    fetch('/api/auth/me').then((r) => { if (r.ok) router.replace('/'); }).catch(() => {});
  }, [router]);

  async function submit(e) {
    e.preventDefault();
    setBusy(true); setErr('');
    const res = await fetch('/api/auth/register', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(form) });
    const data = await res.json().catch(() => ({}));
    setBusy(false);
    if (!res.ok) return setErr(data.error || 'Registration failed');
    router.replace('/');
    router.refresh();
  }

  return (
    <div style={{ maxWidth: 460, margin: '30px auto 0' }}>
      <div className="card" style={{ padding: 26 }}>
        <div style={{ textAlign: 'center', marginBottom: 16 }}>
          <span style={{ display: 'inline-flex', width: 54, height: 54, borderRadius: 16, background: 'var(--primary-soft)', color: 'var(--primary)', alignItems: 'center', justifyContent: 'center' }}><IcBird /></span>
          <div style={{ fontSize: 22, fontWeight: 800, marginTop: 10 }}>Create your farm</div>
          <div className="muted">You become the Farm Admin — invite workers later from Team</div>
        </div>
        <form onSubmit={submit}>
          <div className="row">
            <div className="field" style={{ flex: 2 }}><label>Farm name</label><input value={form.farmName} onChange={set('farmName')} placeholder="e.g. Green Valley Poultry" /></div>
            <div className="field"><label>City / District</label><input value={form.city} onChange={set('city')} placeholder="Namakkal" /></div>
          </div>
          <div className="row mt8">
            <div className="field" style={{ flex: 2 }}><label>Your name</label><input value={form.name} onChange={set('name')} placeholder="Ramesh Kumar" required /></div>
            <div className="field"><label>Phone (optional)</label><input value={form.phone} onChange={set('phone')} placeholder="+91 …" /></div>
          </div>
          <div className="row mt8">
            <div className="field" style={{ flex: 2 }}><label>Email</label><input type="email" value={form.email} onChange={set('email')} placeholder="you@farm.com" required /></div>
            <div className="field"><label>Password (min 8, letters + numbers)</label><input type="password" value={form.password} onChange={set('password')} placeholder="••••••••" minLength={8} required /></div>
          </div>
          <button className="btn b-blue mt12" style={{ width: '100%', justifyContent: 'center' }} disabled={busy}>
            {busy ? 'Creating…' : 'Create Farm — Free Plan'}
          </button>
          {err && <p className="muted" style={{ color: '#d93025', marginTop: 10, textAlign: 'center' }}>{err}</p>}
        </form>
        <p className="muted" style={{ textAlign: 'center', marginTop: 14 }}>
          Already have an account? <Link className="link" href="/login">Sign in</Link>
        </p>
      </div>

      <div className="note" style={{ marginTop: 16 }}>
        <b>Everything is FREE during beta:</b> unlimited flocks &amp; sheds, unlimited AI scans (weight, Poop Scan, audio), egg module,
        team members, PDF reports. No credit card needed — paid plans (if any) will only come at public launch.
      </div>
    </div>
  );
}
