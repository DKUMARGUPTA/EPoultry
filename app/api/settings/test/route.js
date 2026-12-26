import { requireUser } from '@/lib/auth';
import { isAllowedEndpointUrl } from '@/lib/settings';

export const dynamic = 'force-dynamic';

export async function POST(req) {
  const { user, res } = await requireUser(req, 'FARM_ADMIN');
  if (res) return res;

  const body = await req.json().catch(() => null);
  const endpoint = body?.endpoint;
  if (!endpoint) return Response.json({ ok: false, message: 'No endpoint provided' });
  if (!isAllowedEndpointUrl(endpoint)) {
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
