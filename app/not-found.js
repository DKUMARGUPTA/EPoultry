import Link from 'next/link';

export default function NotFound() {
  return (
    <div style={{ maxWidth: 520, margin: '60px auto 0' }}>
      <div className="card" style={{ padding: 32, textAlign: 'center' }}>
        <div style={{ fontSize: 44, fontWeight: 800, color: 'var(--primary)' }}>404</div>
        <h2 style={{ fontSize: 20, fontWeight: 800, marginTop: 8 }}>Page not found</h2>
        <p className="muted" style={{ marginTop: 6 }}>
          The page you are looking for does not exist, moved, or belongs to another farm.
        </p>
        <div style={{ display: 'flex', gap: 10, justifyContent: 'center', marginTop: 18 }}>
          <Link className="btn b-blue" href="/">Back to dashboard</Link>
          <Link className="btn b-grey" href="/flocks">My flocks</Link>
        </div>
      </div>
    </div>
  );
}
