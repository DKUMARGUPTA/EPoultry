// Route-level loading skeleton — shown while server components stream in.
export default function Loading() {
  return (
    <div aria-busy="true" aria-live="polite">
      <div style={{ height: 26, width: 240, borderRadius: 8, background: 'linear-gradient(90deg,#eceff3 25%,#f6f8fb 50%,#eceff3 75%)', backgroundSize: '200% 100%', animation: 'tcShimmer 1.2s infinite linear' }} />
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(200px, 1fr))', gap: 12, marginTop: 18 }}>
        {[0, 1, 2, 3].map((i) => (
          <div key={i} className="card" style={{ padding: 18, height: 96, borderRadius: 12, background: 'linear-gradient(90deg,#eceff3 25%,#f6f8fb 50%,#eceff3 75%)', backgroundSize: '200% 100%', animation: 'tcShimmer 1.2s infinite linear' }} />
        ))}
      </div>
      <style>{`@keyframes tcShimmer { 0% { background-position: 200% 0; } 100% { background-position: -200% 0; } }`}</style>
    </div>
  );
}
