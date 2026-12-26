import { db } from '@/lib/db';

export const dynamic = 'force-dynamic';

/** Liveness + readiness probe for uptime monitors and the admin console. */
export async function GET() {
  const started = Date.now();
  try {
    await db.$queryRaw`SELECT 1`;
    return Response.json({
      status: 'ok',
      database: 'connected',
      latencyMs: Date.now() - started,
      app: 'EPoultry (TaulCam)',
      version: '7.1.0',
      time: new Date().toISOString(),
    });
  } catch (e) {
    return Response.json(
      { status: 'degraded', database: 'unreachable', error: 'Database check failed', time: new Date().toISOString() },
      { status: 503 }
    );
  }
}
