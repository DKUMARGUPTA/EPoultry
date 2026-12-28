// Phase 0 fix verification — attacks that were possible before this patch.
import crypto from 'crypto';

const BASE = 'http://localhost:3000';
let PASS = 0, FAIL = 0;
const ok = (m) => { PASS++; console.log('  PASS ', m); };
const bad = (m) => { FAIL++; console.log('  FAIL ', m); };
const check = (m, got, want) => (String(got) === String(want) ? ok(`${m} (got ${got})`) : bad(`${m} — got ${got}, want ${want}`));

async function api(path, { method = 'GET', body, jar } = {}) {
  const res = await fetch(BASE + path, {
    method,
    headers: { 'Content-Type': 'application/json', 'x-forwarded-for': '10.77.0.6', ...(jar ? { cookie: jar } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  });
  const setCookie = res.headers.get('set-cookie');
  if (setCookie) jar = setCookie.split(';')[0];
  let json = null;
  try { json = await res.json(); } catch {}
  return { status: res.status, json, jar };
}

// Farm-1 demo admin (seeded)
const farmer = await api('/api/auth/login', { method: 'POST', body: { email: 'farmer@taulcam.app', password: 'demo123' } });
check('demo farm admin login', farmer.status, 200);
const flocks1 = await api('/api/flocks', { jar: farmer.jar });
const foreignFlockId = flocks1.json?.[0]?.id;
ok(`farm-1 flock id = ${foreignFlockId}`);

// 1. training-samples GET without login (was: full leak, audit C4)
const anonTs = await fetch(BASE + '/api/training-samples');
check('C4: GET /api/training-samples anon', anonTs.status, 401);

// 2. Farm admin cannot write platform AI keys (audit C2/C6)
const r1 = await api('/api/settings', { method: 'POST', jar: farmer.jar, body: { aiEndpoint: 'http://evil.example.com/steal' } });
check('C2/C6: farm admin aiEndpoint write', r1.status, 403);
// farm key still works for farm admin
const r2 = await api('/api/settings', { method: 'POST', jar: farmer.jar, body: { farmCity: 'Namakkal, Tamil Nadu' } });
check('C2: farm admin farmCity write', r2.status, 200);
// endpoint URL validation on super admin save path
// NOTE: seed.mjs defaults SUPER_ADMIN_EMAIL to the platform owner (araj.dkg@gmail.com);
// dev password default is still super123 (seed.mjs line: superPassword = 'super123').
const super1 = await api('/api/auth/login', { method: 'POST', body: { email: 'araj.dkg@gmail.com', password: process.env.SUPER_ADMIN_PASSWORD || 'super123' } });
check('super admin login (dev default)', super1.status, 200);
const r3 = await api('/api/settings', { method: 'POST', jar: super1.jar, body: { aiEndpoint: 'http://169.254.169.254/latest/meta-data/' } });
check('C6: metadata URL blocked on save', r3.status, 400);
const r4 = await api('/api/settings', { method: 'POST', jar: super1.jar, body: { aiEndpoint: 'https://yolo-vps.example.com/api/v1/estimate-weight' } });
check('C6: valid https URL accepted', r4.status, 200);
// restore builtin
await api('/api/settings', { method: 'POST', jar: super1.jar, body: { aiEndpoint: '', aiProvider: 'builtin' } });

// 3. Cross-farm write via /api/analyze flockId (audit C3)
// Attacker user is created as a fixture (direct DB insert) — the register
// endpoint's own rate limit (4/30min per IP) must not gate this suite.
const uniq = crypto.randomBytes(4).toString('hex');
const { PrismaClient } = await import('@prisma/client');
const { hashPassword: hp } = await import('../lib/auth.node.js');
const dbx = new PrismaClient();
const atkFarm = await dbx.farm.create({ data: { name: `PH0 Attack Farm ${uniq}` } });
const atkUser = await dbx.user.create({
  data: { farmId: atkFarm.id, name: 'Mallory', email: `mallory-${uniq}@evil.test`, passwordHash: hp('attackpass1'), role: 'FARM_ADMIN' },
});
await dbx.$disconnect();
const reg = await api('/api/auth/login', { method: 'POST', body: { email: atkUser.email, password: 'attackpass1' } });
check('attacker fixture login', reg.status, 200);
const atkJar = reg.jar;

// Cross-farm write via /api/analyze flockId (audit C3)
const atk = await api('/api/analyze', { method: 'POST', jar: atkJar, body: { blobs: [{ cx: 10, cy: 10, area: 500, x: 0, y: 0, w: 20, h: 25 }], coverage: 0.1, params: { breed: 'Cobb430Y', age: 25, flockId: foreignFlockId } } });
check('C3: cross-farm analyze flockId', atk.status, 404);

// 4. Cross-farm write via fecal + audio flockId
const atkF = await api('/api/analyze-fecal', { method: 'POST', jar: atkJar, body: { features: { brown: 0.5, red: 0.01, green: 0.02, yellow: 0.01, white: 0.02, orange: 0.02, black: 0.02 }, flockId: foreignFlockId } });
check('C3: cross-farm fecal flockId', atkF.status, 404);
const atkA = await api('/api/analyze-audio', { method: 'POST', jar: atkJar, body: { features: { durationSec: 10, rms: 0.1, rmsStd: 0.02, peakRatio: 0.1, peakRate: 5, zcr: 0.1, silenceRatio: 0.4 }, flockId: foreignFlockId } });
check('C3: cross-farm audio flockId', atkA.status, 404);

// 5. Same-farm fecal/audio now WORK (missing-import fix) — farmer scanning own flock
const ownF = await api('/api/analyze-fecal', { method: 'POST', jar: farmer.jar, body: { features: { brown: 0.55, red: 0.005, green: 0.01, yellow: 0.01, white: 0.02, orange: 0.02, black: 0.08 }, flockId: foreignFlockId } });
check('import-fix: fecal own-flock scan', ownF.status, 200);
const ownA = await api('/api/analyze-audio', { method: 'POST', jar: farmer.jar, body: { features: { durationSec: 20, rms: 0.09, rmsStd: 0.02, peakRatio: 0.08, peakRate: 6, zcr: 0.12, silenceRatio: 0.4 }, flockId: foreignFlockId } });
check('import-fix: audio own-flock scan', ownA.status, 200);
const ownB = await api('/api/analyze-breed', { method: 'POST', jar: farmer.jar, body: { features: { white: 0.7, yellow: 0.1, brown: 0.1, black: 0.02, orange: 0.02, other: 0.06 } } });
check('import-fix: breed scan', ownB.status, 200);

// 6. Cross-farm shed link via flocks POST (audit C3/H4)
const sheds1 = await api('/api/sheds', { jar: farmer.jar });
const foreignShedId = sheds1.json?.[0]?.id;
const atkFlock = await api('/api/flocks', { method: 'POST', jar: atkJar, body: { breed: 'Cobb430Y', startDate: new Date().toISOString().slice(0, 10), chickCount: 100, shedId: foreignShedId } });
check('C3: cross-farm shedId on flock create', atkFlock.status, 404);
// own flock create works + collision-proof code format
const ownFlock = await api('/api/flocks', { method: 'POST', jar: farmer.jar, body: { breed: 'Ross308', startDate: new Date().toISOString().slice(0, 10), chickCount: 500 } });
check('H4: own flock create ok', ownFlock.status, 201);
check('H4: code is collision-proof format', /^FLC-\d{4}-[A-HJ-NP-Z2-9]{5}$/.test(ownFlock.json?.code || ''), true);

// 7. Plan self-upgrade blocked (audit C8)
const planAtk = await api('/api/farm/plan', { method: 'PATCH', jar: farmer.jar, body: { plan: 'ENTERPRISE' } });
check('C8: farm admin plan self-upgrade', planAtk.status, 403);

// 8. training-samples POST cross-farm flockId (audit C3/C4)
const atkTs = await api('/api/training-samples', { method: 'POST', jar: atkJar, body: { birdCount: 10, avgWeight: 1.2, flockId: foreignFlockId } });
check('C3: cross-farm training sample', atkTs.status, 404);

// 9. Analyses save with absurd payload clamped (audit H5)
const clamped = await api('/api/analyses', { method: 'POST', jar: farmer.jar, body: { flockId: foreignFlockId, payload: { count: 999999, avgWeight: 55, minWeight: 1, maxWeight: 60, uniformity: 500, cvPercent: -5, smallCount: 3, riskLevel: 'HAX', engine: 'x'.repeat(99), recommendations: ['a', 'b'], birds: [] } } });
check('H5: analyses save accepted (clamped)', clamped.status, 201);
// No GET handler on /api/analyses — verify the persisted row straight from the DB.
const dbx2 = new PrismaClient();
const row = await dbx2.analysisResult.findFirst({ where: { flockId: foreignFlockId }, orderBy: { createdAt: 'desc' } });
await dbx2.$disconnect();
check('H5: birdCount clamped', row?.birdCount <= 20000, true);
check('H5: avgWeight clamped', row?.avgWeight <= 10, true);
check('H5: engine sanitized', (row?.engine || '').length <= 40 && row?.engine !== 'x'.repeat(99), true);
check('H5: riskLevel whitelisted', ['Low', 'Medium', 'High', 'Unknown'].includes(row?.riskLevel), true);
check('H5: uniformity clamped', row?.uniformity <= 100, true);

// 10. fecal action text has no medicine names (audit C7)
const fecalJson = ownF.json?.action || '';
check('C7: no drug names in fecal action', /toltrazuril|amprolium/i.test(fecalJson), false);

console.log(`\nPHASE0 RESULT: ${PASS} passed, ${FAIL} failed`);
// Clean up the attacker fixture (like security-smoke.sh does).
const { PrismaClient: PC } = await import('@prisma/client');
const cl = new PC();
await cl.session.deleteMany({ where: { userId: atkUser.id } });
await cl.user.delete({ where: { id: atkUser.id } });
await cl.farm.delete({ where: { id: atkFarm.id } });
await cl.$disconnect();
process.exit(FAIL ? 1 : 0);
