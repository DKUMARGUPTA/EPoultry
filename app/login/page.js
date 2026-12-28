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
  const [showPw, setShowPw] = useState(false);
  const [helpOpen, setHelpOpen] = useState(false);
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
    setErr('');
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
          <div style={{ fontSize: 22, fontWeight: 800, marginTop: 10 }}>Sign in to EPoultry</div>
          <div className="muted">Your flock&apos;s control room — weight scans, health alerts, daily playbook</div>
        </div>
        <form onSubmit={submit}>
          <div className="field" style={{ marginBottom: 12 }}>
            <label>Email</label>
            <input type="email" value={form.email} onChange={set('email')} placeholder="you@farm.com" required autoFocus autoComplete="email" />
          </div>
          <div className="field" style={{ marginBottom: 14 }}>
            <label>Password</label>
            <div style={{ position: 'relative' }}>
              <input
                type={showPw ? 'text' : 'password'}
                value={form.password}
                onChange={set('password')}
                placeholder="••••••••"
                required
                autoComplete="current-password"
                style={{ width: '100%', paddingRight: 58 }}
              />
              <button
                type="button"
                onClick={() => setShowPw(!showPw)}
                style={{
                  position: 'absolute', right: 8, top: '50%', transform: 'translateY(-50%)',
                  background: 'none', border: 'none', color: 'var(--primary)', fontWeight: 700,
                  fontSize: 11, cursor: 'pointer', padding: 6, letterSpacing: '.3px',
                }}
              >
                {showPw ? 'HIDE' : 'SHOW'}
              </button>
            </div>
          </div>
          <button className="btn b-blue" style={{ width: '100%', justifyContent: 'center' }} disabled={busy}>
            {busy ? 'Signing in…' : 'Sign In'}
          </button>
          {err && (
            <div style={{ background: '#fce8e6', border: '1px solid #f5c6c2', borderRadius: 8, padding: '9px 12px', marginTop: 12, fontSize: 12.5, color: '#b3261e', textAlign: 'center', fontWeight: 600 }}>
              {err}
            </div>
          )}
        </form>

        <div style={{ textAlign: 'center', marginTop: 12, fontSize: 12 }}>
          <button type="button" className="link" style={{ background: 'none', border: 'none', cursor: 'pointer', padding: 0, fontSize: 12 }} onClick={() => setHelpOpen(!helpOpen)}>
            Forgot password?
          </button>
          <span className="muted"> · </span>
          New here? <Link className="link" href="/register">Create a farm account</Link>
        </div>

        {helpOpen && (
          <div className="note" style={{ marginTop: 12, fontSize: 11.5 }}>
            <b>Password reset — no email needed:</b>
            <ul style={{ margin: '6px 0 0', paddingLeft: 18, lineHeight: 1.7 }}>
              <li><b>Farm members:</b> ask your Farm Admin to send you a one-time reset link from the <b>Team</b> page.</li>
              <li><b>Farm admins:</b> the platform Admin Console can issue reset links for any account.</li>
              <li>Already have a token? Open it on the <Link className="link" href="/reset">reset page</Link>.</li>
            </ul>
          </div>
        )}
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
