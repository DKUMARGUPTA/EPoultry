import { db } from '@/lib/db';
import { requireUser } from '@/lib/auth';
import { featureEnabled } from '@/lib/plans';
import { logActivity } from '@/lib/log';

export const dynamic = 'force-dynamic';

// GET: the GST rate rows visible to this farm — farm-scoped rows + platform
// defaults (farmId null, AppSetting precedent). The code never hardcodes rates;
// rows are entered only after the farm's CA verifies them (gotcha).
export async function GET(req) {
  const { user, res } = await requireUser(req, 'FARMER');
  if (res) return res;
  if (!user.farmId) return Response.json({ rates: [] });
  const rates = await db.taxRate.findMany({
    where: { OR: [{ farmId: user.farmId }, { farmId: null }] },
    orderBy: [{ code: 'asc' }, { effectiveFrom: 'desc' }],
  });
  return Response.json({
    rates: rates.map((r) => ({
      id: r.id, code: r.code, name: r.name, ratePct: r.ratePct, hsnCode: r.hsnCode,
      effectiveFrom: r.effectiveFrom, active: r.active, farmScoped: r.farmId != null,
    })),
  });
}

// POST: add a TaxRate row. FARM_ADMIN adds farm-scoped rows; SUPER_ADMIN may
// add platform defaults (farmId null). Accepting a rate is a compliance act —
// the UI copy says so and the audit log records who entered it.
export async function POST(req) {
  const { user, res } = await requireUser(req, 'FARM_ADMIN');
  if (res) return res;
  if (!user.farmId) return Response.json({ error: 'No farm context' }, { status: 400 });
  if (!featureEnabled(user.plan, 'accountingModule')) {
    return Response.json({ error: 'The Accounting module is a Pro feature — upgrade to enable it.', upgradeRequired: true }, { status: 402 });
  }

  const body = await req.json().catch(() => null);
  if (!body) return Response.json({ error: 'Invalid JSON body' }, { status: 400 });

  const code = String(body.code || '').trim().toUpperCase().slice(0, 40);
  if (!/^[A-Z0-9_]+$/.test(code)) return Response.json({ error: 'code must be letters/digits/underscore (e.g. BIRD_SALE)' }, { status: 400 });
  const name = String(body.name || '').trim().slice(0, 120);
  if (!name) return Response.json({ error: 'name is required — include your CA verification reference' }, { status: 400 });

  const ratePct = Number(body.ratePct);
  if (!Number.isFinite(ratePct) || ratePct < 0 || ratePct > 100) return Response.json({ error: 'ratePct must be a percent between 0 and 100' }, { status: 400 });

  const hsnCode = String(body.hsnCode || '').trim().slice(0, 12) || null;
  const effectiveFrom = body.effectiveFrom ? new Date(body.effectiveFrom) : new Date();
  if (isNaN(effectiveFrom.getTime())) return Response.json({ error: 'Invalid effectiveFrom date' }, { status: 400 });

  // farmId null (platform default) only for SUPER_ADMIN — a farm can never edit global tax law.
  const platformDefault = body.platformDefault === true;
  if (platformDefault && user.role !== 'SUPER_ADMIN') {
    return Response.json({ error: 'Only the platform owner can add default rates for all farms' }, { status: 403 });
  }

  try {
    const rate = await db.taxRate.create({
      data: {
        farmId: platformDefault ? null : user.farmId,
        code,
        name,
        ratePct,
        hsnCode,
        effectiveFrom,
        active: body.active !== false,
      },
    });
    await logActivity({
      farmId: user.farmId, farmName: user.farm?.name, userId: user.id, actor: user.name,
      action: 'erp.taxrate.create',
      detail: `${code} @ ${ratePct}%${platformDefault ? ' (platform default)' : ''} — ${name}`,
    });
    return Response.json({ ok: true, rateId: rate.id }, { status: 201 });
  } catch (e) {
    if (e?.code === 'P2002') return Response.json({ error: 'A row with this code already exists for this scope — update it instead (or set effectiveFrom to a later date)' }, { status: 409 });
    throw e;
  }
}
