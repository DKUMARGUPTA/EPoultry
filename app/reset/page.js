'use client';

import { useState, useEffect } from 'react';
import Link from 'next/link';
import { IcBird } from '@/components/icons';

export default function ResetPasswordPage() {
  const [token, setToken] = useState('');
  const [form, setForm] = useState({ password: '', confirm: '' });
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const [done, setDone] = useState(false);

  // Reset links look like /reset?token=<one-time value>
  useEffect(() => {
    const t = new URLSearchParams(window.location.search).get('token');
    if (t) setToken(t);
  }, []);

  async function submit(e) {
    e.preventDefault();
    setErr('');
    if (form.password !== form.confirm) {
      return setErr('The two passwords do not match');
    }
    setBusy(true);
    const res = await fetch('/api/auth/reset', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ token, password: form.password }),
    });
    const data = await res.json().catch(() => ({}));
    setBusy(false);
    if (!res.ok) return setErr(data.error || 'Reset failed');
    setDone(true);
  }

  return (
    <div style={{ maxWidth: 430, margin: '30px auto 0' }}>
      <div className="card" style={{ padding: 26 }}>
        <div style={{ textAlign: 'center', marginBottom: 16 }}>
          <span style={{ display: 'inline-flex', width: 54, height: 54, borderRadius: 16, background: 'var(--primary-soft)', color: 'var(--primary)', alignItems: 'center', justifyContent: 'center' }}><IcBird /></span>
          <div style={{ fontSize: 22, fontWeight: 800, marginTop: 10 }}>Set a new password</div>
          <div className="muted">Reset links are one-time and expire in 30 minutes</div>
        </div>

        {done ? (
          <>
            <div className="successbox">
              <b>Password updated.</b> All old sessions were signed out. You can sign in with your new password now.
            </div>
            <Link className="btn b-blue mt12" style={{ width: '100%', justifyContent: 'center' }} href="/login">Go to Sign in</Link>
          </>
        ) : (
          <form onSubmit={submit}>
            <div className="field" style={{ marginBottom: 12 }}>
              <label>Reset token</label>
              <input
                value={token}
                onChange={(e) => setToken(e.target.value.trim())}
                placeholder="Paste the token from your reset link"
                required
                spellCheck={false}
              />
              <div className="muted" style={{ fontSize: 10.5, marginTop: 4 }}>
                Usually filled automatically when you open the link your farm admin shared.
              </div>
            </div>
            <div className="field" style={{ marginBottom: 12 }}>
              <label>New password (min 8, letters + numbers)</label>
              <input type="password" value={form.password} onChange={(e) => setForm({ ...form, password: e.target.value })} placeholder="••••••••" minLength={8} required />
            </div>
            <div className="field" style={{ marginBottom: 14 }}>
              <label>Confirm new password</label>
              <input type="password" value={form.confirm} onChange={(e) => setForm({ ...form, confirm: e.target.value })} placeholder="••••••••" minLength={8} required />
            </div>
            <button className="btn b-blue" style={{ width: '100%', justifyContent: 'center' }} disabled={busy}>
              {busy ? 'Updating…' : 'Update password'}
            </button>
            {err && <p className="muted" style={{ color: '#d93025', marginTop: 10, textAlign: 'center' }}>{err}</p>}
          </form>
        )}

        <p className="muted" style={{ textAlign: 'center', marginTop: 14 }}>
          No reset link? Farm members: ask your Farm Admin (Team page) · <Link className="link" href="/login">Back to sign in</Link>
        </p>
      </div>
    </div>
  );
}
