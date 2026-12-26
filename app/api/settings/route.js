import { db } from '@/lib/db';
import { requireUser } from '@/lib/auth';
import { logActivity } from '@/lib/log';

export const dynamic = 'force-dynamic';

export async function GET() {
  const rows = await db.appSetting.findMany();
  await logActivity({ farmId: user.farmId, farmName: user.farm?.name, userId: user.id, actor: user.name, action: 'settings.update', detail: Object.keys(body).join(', ') });
  return Response.json(Object.fromEntries(rows.map((x) => [x.key, x.value])));
}

export async function POST(req) {
  const { res } = await requireUser(req, 'FARM_ADMIN');
  if (res) return res;

  const body = await req.json();
  const allowed = ['aiProvider', 'aiEndpoint', 'aiModel', 'aiTimeoutMs', 'aiFecalEndpoint', 'aiAudioEndpoint'];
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
