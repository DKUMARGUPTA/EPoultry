'use client';

import Link from 'next/link';
import { IcBird } from '@/components/icons';

export default function Error({ error, reset }) {
  return (
    <div style={{ maxWidth: 520, margin: '60px auto 0' }}>
      <div className="card" style={{ padding: 32, textAlign: 'center' }}>
        <span style={{ display: 'inline-flex', width: 60, height: 60, borderRadius: 18, background: '#fce8e6', color: '#d93025', alignItems: 'center', justifyContent: 'center' }}><IcBird /></span>
        <h2 style={{ fontSize: 22, fontWeight: 800, marginTop: 14 }}>Something went wrong</h2>
        <p className="muted" style={{ marginTop: 6 }}>
          The page hit an unexpected error. Your data is safe — try again, and if it keeps failing please note what you were doing.
        </p>
        <div style={{ display: 'flex', gap: 10, justifyContent: 'center', marginTop: 18 }}>
          <button className="btn b-blue" onClick={() => reset()}>Try again</button>
          <Link className="btn b-grey" href="/">Back to dashboard</Link>
        </div>
      </div>
    </div>
  );
}
