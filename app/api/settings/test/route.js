import { requireUser } from '@/lib/auth';

export const dynamic = 'force-dynamic';

/**
 * Ping the configured external inference endpoint (no image needed).
 * Admin-only. The most dangerous SSRF target — cloud metadata / link-local
 * services — is always blocked; loopback & LAN hosts are allowed because a
 * self-hosted inference engine (e.g. localhost:8001) is a supported setup
 * and this endpoint already requires an authenticated admin.
 */
function isPublicHttpUrl(raw) {
  let u;
  try {
    u = new URL(String(raw));
  } catch {
    return false;
  }
  if (u.protocol !== 'http:' && u.protocol !== 'https:') return false;
  const host = u.hostname.toLowerCase();
  // Cloud metadata endpoints and non-routable link-local targets
  if (host === 'metadata.google.internal' || host === '169.254.169.254') return false;
  if (host === '0.0.0.0' || host === '::' || host === '::1' || host === '[::]') return false;
  const ipv4 = host.match(/^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/);
  if (ipv4) {
    const [a, b] = [Number(ipv4[1]), Number(ipv4[2])];
    if (a === 169 && b === 254) return false; // link-local (cloud metadata range)
    if (a === 0) return false; // 0.0.0.0/8
    return true;
  }
  return true; // regular domain or loopback/LAN host — admin-gated, allowed
}

export async function POST(req) {
  const { user, res } = await requireUser(req, 'FARM_ADMIN');
  if (res) return res;

  const body = await req.json().catch(() => null);
  const endpoint = body?.endpoint;
  if (!endpoint) return Response.json({ ok: false, message: 'No endpoint provided' });
  if (!isPublicHttpUrl(endpoint)) {
    return Response.json({ ok: false, message: 'Blocked — endpoint must be a valid http(s) URL (metadata/link-local targets are not allowed)' }, { status: 400 });
  }

  const ctl = new AbortController();
  const t = setTimeout(() => ctl.abort(), 8000);
  try {
    const out = await fetch(endpoint, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ test: true }),
      signal: ctl.signal,
      redirect: 'error',
    });
    let message = `Reachable — HTTP ${out.status}`;
    try {
      const j = await out.json();
      if (j && typeof j === 'object') message += ` — keys: ${Object.keys(j).slice(0, 5).join(', ') || '(empty object)'}`;
    } catch { /* non-JSON response is fine */ }
    return Response.json({ ok: out.ok, status: out.status, message });
  } catch (e) {
    return Response.json({ ok: false, message: `Failed: ${e.message}` });
  } finally {
    clearTimeout(t);
  }
}
