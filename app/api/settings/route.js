import { db } from '@/lib/db';
import { requireUser } from '@/lib/auth';
import { logActivity } from '@/lib/log';

export const dynamic = 'force-dynamic';

export async function GET(req) {
  const { user, res } = await requireUser(req, 'FARMER');
  if (res) return res;
  const rows = await db.appSetting.findMany();
  return Response.json(Object.fromEntries(rows.map((x) => [x.key, x.value])));
}

export async function POST(req) {
  const { res } = await requireUser(req, 'FARM_ADMIN');
  if (res) return res;

  const body = await req.json();
  const allowed = ['aiProvider', 'aiEndpoint', 'aiModel', 'aiTimeoutMs', 'aiFecalEndpoint', 'aiAudioEndpoint', 'farmLat', 'farmLon', 'farmCity'];
  for (const key of allowed) {
    if (body[key] !== undefined) {
      await db.appSetting.upsert({
        where: { key },
        update: { value: String(body[key]) },
        create: { key, value: String(body[key]) },
      });
    }
  }
  const rows = await db.appSetting.findMany();
  return Response.json(Object.fromEntries(rows.map((x) => [x.key, x.value])));
}
