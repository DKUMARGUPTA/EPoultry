import { db } from '@/lib/db';

export const dynamic = 'force-dynamic';

/** Save a completed analysis payload against a flock (Analyzer "Save to Flock"). */
export async function POST(req) {
  const body = await req.json();
  if (!body.flockId || !body.payload) return Response.json({ error: 'flockId and payload are required' }, { status: 400 });
  const p = body.payload;
  if (!p.count) return Response.json({ error: 'Nothing to save — no birds detected' }, { status: 400 });
  const row = await db.analysisResult.create({
    data: {
      flockId: parseInt(body.flockId),
      birdCount: p.count,
      avgWeight: p.avgWeight ?? 0,
      minWeight: p.minWeight ?? 0,
      maxWeight: p.maxWeight ?? 0,
      uniformity: p.uniformity ?? 0,
      cvPercent: p.cvPercent ?? 0,
      smallCount: p.smallCount ?? 0,
      riskLevel: p.riskLevel ?? 'Unknown',
      engine: p.engine || 'builtin-heuristic-v2',
      recommendations: JSON.stringify(p.recommendations || []),
      birdDetails: JSON.stringify(p.birds || []),
    },
  });
  return Response.json({ ok: true, id: row.id }, { status: 201 });
}
