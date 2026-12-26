'use client';

import { useState, useEffect } from 'react';
import { useRouter } from 'next/navigation';
import Link from 'next/link';
import { IcBird } from '@/components/icons';

export default function LoginPage() {
  const router = useRouter();
  const [form, setForm] = useState({ email: '', password: '' });
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const set = (k) => (e) => setForm({ ...form, [k]: e.target.value });

  // Where to go after sign-in — middleware sets ?next= when bouncing from an app page.
  const nextPath = new URLSearchParams(typeof window !== 'undefined' ? window.location.search : '').get('next');
  const safeNext = nextPath && nextPath.startsWith('/') && !nextPath.startsWith('//') ? nextPath : '/';

  useEffect(() => {
    fetch('/api/auth/me').then((r) => { if (r.ok) router.replace(safeNext); }).catch(() => {});
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [router]);

  async function submit(e) {
    e.preventDefault();
    setBusy(true); setErr('');
    const res = await fetch('/api/auth/login', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(form) });
    const data = await res.json().catch(() => ({}));
    setBusy(false);
    if (!res.ok) return setErr(data.error || 'Login failed');
    router.replace(safeNext);
    router.refresh();
  }

  function fill(email, password) {
    setForm({ email, password });
  }

  // Audit C5 fix: demo credentials are no longer hard-coded into the UI.
  // Hosted-demo deployments can opt in via NEXT_PUBLIC_SHOW_DEMO_CREDENTIALS=1,
  // and even then only non-privileged demo roles are shown — never the super
  // admin account.
  const SHOW_DEMO = process.env.NEXT_PUBLIC_SHOW_DEMO_CREDENTIALS === '1';

  return (
    <div style={{ maxWidth: 430, margin: '30px auto 0' }}>
      <div className="card" style={{ padding: 26 }}>
        <div style={{ textAlign: 'center', marginBottom: 16 }}>
          <span style={{ display: 'inline-flex', width: 54, height: 54, borderRadius: 16, background: 'var(--primary-soft)', color: 'var(--primary)', alignItems: 'center', justifyContent: 'center' }}><IcBird /></span>
          <div style={{ fontSize: 22, fontWeight: 800, marginTop: 10 }}>Sign in to TaulCam</div>
          <div className="muted">World-class poultry farm management, powered by AI</div>
        </div>
        <form onSubmit={submit}>
          <div className="field" style={{ marginBottom: 12 }}>
            <label>Email</label>
            <input type="email" value={form.email} onChange={set('email')} placeholder="you@farm.com" required autoFocus />
          </div>
          <div className="field" style={{ marginBottom: 14 }}>
            <label>Password</label>
            <input type="password" value={form.password} onChange={set('password')} placeholder="••••••••" required />
          </div>
          <button className="btn b-blue" style={{ width: '100%', justifyContent: 'center' }} disabled={busy}>
            {busy ? 'Signing in…' : 'Sign In'}
          </button>
          {err && <p className="muted" style={{ color: '#d93025', marginTop: 10, textAlign: 'center' }}>{err}</p>}
        </form>
        <p className="muted" style={{ textAlign: 'center', marginTop: 14 }}>
          New here? <Link className="link" href="/register">Create a farm account</Link>
        </p>
      </div>

      {SHOW_DEMO && (
        <div className="card" style={{ padding: 16 }}>
          <h3>Demo accounts (click to fill)</h3>
          <div className="tblwrap">
            <table className="tbl">
              <thead><tr><th>Role</th><th>Email</th><th>Password</th></tr></thead>
              <tbody>
                <tr style={{ cursor: 'pointer' }} onClick={() => fill('farmer@taulcam.app', 'demo123')}>
                  <td><span className="chip blue">Farm Admin</span></td><td>farmer@taulcam.app</td><td>demo123</td>
                </tr>
                <tr style={{ cursor: 'pointer' }} onClick={() => fill('worker@taulcam.app', 'worker123')}>
                  <td><span className="chip grey">Farmer (worker)</span></td><td>worker@taulcam.app</td><td>worker123</td>
                </tr>
              </tbody>
            </table>
          </div>
          <p className="muted mt8">Throwaway demo data on the hosted demo site only. Platform console access is never shared here.</p>
        </div>
      )}
    </div>
  );
}
