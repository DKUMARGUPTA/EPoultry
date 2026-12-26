import { cookies } from 'next/headers';
import { destroySession, clearCookie, SESSION_COOKIE } from '@/lib/auth';

export const dynamic = 'force-dynamic';

export async function POST() {
  const store = await cookies();
  const token = store.get(SESSION_COOKIE)?.value;
  await destroySession(token);
  return Response.json({ ok: true }, { headers: { 'Set-Cookie': clearCookie() } });
}
