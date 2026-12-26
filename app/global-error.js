'use client';

export default function GlobalError({ error, reset }) {
  return (
    <html lang="en">
      <body style={{ fontFamily: 'system-ui, sans-serif', display: 'grid', placeItems: 'center', minHeight: '100vh', background: '#f6f8fb' }}>
        <div style={{ textAlign: 'center', padding: 32 }}>
          <h1 style={{ fontSize: 22, fontWeight: 800 }}>Application error</h1>
          <p style={{ color: '#5f6368', margin: '8px 0 18px' }}>The app failed to start this view. Please try again.</p>
          <button onClick={() => reset()} style={{ padding: '10px 22px', borderRadius: 10, border: 'none', background: '#1a73e8', color: '#fff', fontWeight: 600, cursor: 'pointer' }}>Try again</button>
        </div>
      </body>
    </html>
  );
}
