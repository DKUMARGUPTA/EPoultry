export const dynamic = 'force-dynamic';

/** Ping the configured external inference endpoint (no image needed). */
export async function POST(req) {
  const { endpoint } = await req.json();
  if (!endpoint) return Response.json({ ok: false, message: 'No endpoint provided' });
  const ctl = new AbortController();
  const t = setTimeout(() => ctl.abort(), 8000);
  try {
    const res = await fetch(endpoint, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ test: true }),
      signal: ctl.signal,
    });
    let message = `Reachable — HTTP ${res.status}`;
    try {
      const j = await res.json();
      if (j && typeof j === 'object') message += ` — keys: ${Object.keys(j).slice(0, 5).join(', ') || '(empty object)'}`;
    } catch { /* non-JSON response is fine */ }
    return Response.json({ ok: res.ok, status: res.status, message });
  } catch (e) {
    return Response.json({ ok: false, message: `Failed: ${e.message}` });
  } finally {
    clearTimeout(t);
  }
}
