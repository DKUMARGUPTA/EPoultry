// ---------------------------------------------------------------------------
// Teach Mode (Phase 1) verification — calibration + demo-mode gate + tenancy.
// Run: node scripts/test-teach-mode.mjs   (dev server on :3000, seeded DB)
// ---------------------------------------------------------------------------
const BASE = 'http://localhost:3000';

// Absolute DATABASE_URL for direct Prisma checks (relative file: URLs resolve
// differently between contexts — see README deploy notes).
process.env.DATABASE_URL ||= 'file:' + new URL('../prisma/dev.db', import.meta.url).pathname;

let PASS = 0, FAIL = 0;
const ok = (m) => { PASS++; console.log('  PASS ', m); };
const bad = (m) => { FAIL++; console.log('  FAIL ', m); };
const check = (m, got, want) => (String(got) === String(want) ? ok(`${m} (got ${got})`) : bad(`${m} — got ${got}, want ${want}`));
const truthy = (m, cond) => (cond ? ok(m) : bad(m));

async function api(path, { method = 'GET', body, jar } = {}) {
  const res = await fetch(BASE + path, {
    method,
    headers: { 'Content-Type': 'application/json', ...(jar ? { cookie: jar } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  });
  const setCookie = res.headers.get('set-cookie');
  if (setCookie) jar = setCookie.split(';')[0];
  let json = null;
  try { json = await res.json(); } catch {}
  return { status: res.status, json, jar };
}

const blobs = (areas) => areas.map((a, i) => ({ cx: 100 + i * 60, cy: 120 + i * 40, area: a, x: 10, y: 10, w: 40, h: 30 }));
const scan = (flockId, areas, jar, age = 25) =>
  api('/api/analyze', { method: 'POST', jar, body: { blobs: blobs(areas), coverage: 0.2, params: { breed: 'Cobb430Y', age, flockId } } });

// --- fixtures ---------------------------------------------------------------
const farmer = await api('/api/auth/login', { method: 'POST', body: { email: 'farmer@taulcam.app', password: 'demo123' } });
check('demo farm admin login', farmer.status, 200);
const jar = farmer.jar;

// Fresh flocks so re-runs never see a stale calibration.
async function makeFlock(breed = 'Cobb430Y') {
  const r = await api('/api/flocks', { method: 'POST', jar, body: { breed, startDate: new Date().toISOString().slice(0, 10), chickCount: 500 } });
  if (r.status !== 201) { bad(`flock fixture create (${r.status}): ${JSON.stringify(r.json)}`); return null; }
  return r.json;
}
const flockA = await makeFlock();          // calibrated target
const flockB = await makeFlock('Ross308'); // stays uncalibrated (demo mode)
const flockC = await makeFlock();          // noisy-calibration target
truthy('fixtures ready', !!(flockA && flockB && flockC));

// Attacker farm/user fixture (direct DB insert — register rate limit is a feature, not a gate here).
const crypto = await import('crypto');
const { PrismaClient } = await import('@prisma/client');
const { hashPassword } = await import('../lib/auth.node.js');
const dbx = new PrismaClient();
const uniq = crypto.randomBytes(4).toString('hex');
const atkFarm = await dbx.farm.create({ data: { name: `TM Attack Farm ${uniq}` } });
const atkUser = await dbx.user.create({
  data: { farmId: atkFarm.id, name: 'Mallory', email: `mallory-tm-${uniq}@evil.test`, passwordHash: hashPassword('attackpass1'), role: 'FARM_ADMIN' },
});
// (dbx stays open — later sections count analysis rows and read the calibration table)
const atk = await api('/api/auth/login', { method: 'POST', body: { email: atkUser.email, password: 'attackpass1' } });
check('attacker fixture login', atk.status, 200);

// --- 0. Auth gate ------------------------------------------------------------
const anonCal = await api('/api/calibrate', { method: 'POST', body: { flockId: flockA.id, samples: [{ areaPx: 5000, weightKg: 0.88 }, { areaPx: 6000, weightKg: 1.15 }, { areaPx: 7000, weightKg: 1.45 }] } });
check('anon POST /api/calibrate -> 401', anonCal.status, 401);

// --- 1. No calibration -> demo mode (no kg anywhere) -------------------------
const before = await dbx.analysisResult.count({ where: { flockId: flockB.id } });
const demo = await scan(flockB.id, [6000, 7000, 5200], jar);
check('demo scan status', demo.status, 200);
check('demo: showKg false', demo.json?.showKg, false);
check('demo: status demo', demo.json?.status, 'demo');
check('demo: message present', !!demo.json?.message, true);
check('demo: avgWeight hidden', demo.json?.avgWeight ?? null, null);
check('demo: birds carry areaPx', (demo.json?.birds || []).length > 0 && demo.json.birds.every((b) => b.areaPx > 0), true);
check('demo: all bird weights null', (demo.json?.birds || []).every((b) => b.weight === null), true);
check('demo: relative uniformity present', typeof demo.json?.uniformity === 'number', true);
const after = await dbx.analysisResult.count({ where: { flockId: flockB.id } });
check('demo scan NOT persisted to flock', after, before);

// Demo payload cannot be saved via /api/analyses either (fake-0 rows blocked).
const saveDemo = await api('/api/analyses', { method: 'POST', jar, body: { flockId: flockB.id, payload: { ...demo.json, saved: undefined } } });
check('analyses save of demo payload -> 400', saveDemo.status, 400);

// --- 2. Too few samples rejected ----------------------------------------------
const two = await api('/api/calibrate', { method: 'POST', jar, body: { flockId: flockA.id, samples: [{ areaPx: 5000, weightKg: 0.88 }, { areaPx: 7000, weightKg: 1.45 }] } });
check('2 samples -> 400', two.status, 400);

// --- 3. Invalid weights rejected ----------------------------------------------
const wLow = await api('/api/calibrate', { method: 'POST', jar, body: { flockId: flockA.id, samples: [{ areaPx: 5000, weightKg: 0.05 }, { areaPx: 6000, weightKg: 1.2 }, { areaPx: 7000, weightKg: 1.4 }] } });
check('weightKg 0.05 -> 400', wLow.status, 400);
const wHigh = await api('/api/calibrate', { method: 'POST', jar, body: { flockId: flockA.id, samples: [{ areaPx: 5000, weightKg: 11 }, { areaPx: 6000, weightKg: 1.2 }, { areaPx: 7000, weightKg: 1.4 }] } });
check('weightKg 11 -> 400', wHigh.status, 400);
const aZero = await api('/api/calibrate', { method: 'POST', jar, body: { flockId: flockA.id, samples: [{ areaPx: 0, weightKg: 0.9 }, { areaPx: 6000, weightKg: 1.2 }, { areaPx: 7000, weightKg: 1.4 }] } });
check('areaPx 0 -> 400', aZero.status, 400);
const aNeg = await api('/api/calibrate', { method: 'POST', jar, body: { flockId: flockA.id, samples: [{ areaPx: -5, weightKg: 0.9 }, { areaPx: 6000, weightKg: 1.2 }, { areaPx: 7000, weightKg: 1.4 }] } });
check('areaPx -5 -> 400', aNeg.status, 400);
const idArea = await api('/api/calibrate', { method: 'POST', jar, body: { flockId: flockA.id, samples: [{ areaPx: 6000, weightKg: 0.9 }, { areaPx: 6000, weightKg: 1.2 }, { areaPx: 6000, weightKg: 1.4 }] } });
check('identical areas -> 400 (no fit)', idArea.status, 400);

// --- 4. Cross-farm calibration -> opaque 404 -----------------------------------
const xCal = await api('/api/calibrate', { method: 'POST', jar: atk.jar, body: { flockId: flockA.id, samples: [{ areaPx: 5000, weightKg: 0.88 }, { areaPx: 6000, weightKg: 1.15 }, { areaPx: 7000, weightKg: 1.45 }] } });
check('cross-farm calibrate -> 404', xCal.status, 404);
const xScan = await scan(flockA.id, [6000, 7000, 5200], atk.jar);
check('cross-farm analyze -> 404', xScan.status, 404);

// --- 5. Good calibration (3-5 birds, R² > 0.7) -> calibrated mode --------------
const goodSamples = [
  { areaPx: 5000, weightKg: 0.88 },
  { areaPx: 6000, weightKg: 1.15 },
  { areaPx: 6500, weightKg: 1.3 },
  { areaPx: 7000, weightKg: 1.45 },
  { areaPx: 8000, weightKg: 1.77 },
];
const cal = await api('/api/calibrate', { method: 'POST', jar, body: { flockId: flockA.id, samples: goodSamples } });
check('calibrate status', cal.status, 200);
check('calibrate: status calibrated', cal.json?.status, 'calibrated');
truthy('calibrate: R² > 0.7', cal.json?.rSquared > 0.7);
truthy('calibrate: alpha > 0', cal.json?.alpha > 0);
check('calibrate: sampleCount', cal.json?.sampleCount, 5);

const calScan = await scan(flockA.id, [6000, 7000, 5200], jar);
check('calibrated scan status', calScan.status, 200);
check('calibrated: showKg true', calScan.json?.showKg, true);
check('calibrated: status', calScan.json?.status, 'calibrated');
check('calibrated: engine', calScan.json?.engine, 'calibrated-teach-v1');
truthy('calibrated: R² >= 0.7', calScan.json?.rSquared >= 0.7);
check('calibrated: all weights present', (calScan.json?.birds || []).every((b) => typeof b.weight === 'number' && b.weight > 0), true);
truthy('calibrated: avg ~1.18 kg (0.8-1.6)', calScan.json?.avgWeight > 0.8 && calScan.json?.avgWeight < 1.6);
truthy('calibrated: min <= avg <= max', calScan.json?.minWeight <= calScan.json?.avgWeight && calScan.json?.avgWeight <= calScan.json?.maxWeight);
check('calibrated: per-bird confidence = R²', (calScan.json?.birds || []).every((b) => b.confidence === calScan.json.rSquared), true);
check('calibrated: persisted', calScan.json?.saved, true);

// --- 6. Weak fit (R² < 0.7) -> stored but kg stays hidden ----------------------
const noisy = await api('/api/calibrate', {
  method: 'POST', jar,
  body: { flockId: flockC.id, samples: [
    { areaPx: 4000, weightKg: 0.5 }, { areaPx: 8000, weightKg: 2.4 },
    { areaPx: 12000, weightKg: 0.7 }, { areaPx: 16000, weightKg: 2.2 },
  ] },
});
check('noisy calibrate accepted', noisy.status, 200);
check('noisy: status demo', noisy.json?.status, 'demo');
truthy('noisy: R² < 0.7 (got ' + noisy.json?.rSquared + ')', noisy.json?.rSquared < 0.7);
truthy('noisy: alpha still > 0', noisy.json?.alpha > 0);
const noisyScan = await scan(flockC.id, [6000, 7000, 5200], jar);
check('noisy flock: showKg false', noisyScan.json?.showKg, false);
check('noisy flock: avgWeight hidden', noisyScan.json?.avgWeight ?? null, null);

// --- 7. Re-calibrate same flock -> upsert (one row, new fit wins) --------------
const firstK = cal.json.k;
const recal = await api('/api/calibrate', {
  method: 'POST', jar,
  body: { flockId: flockA.id, samples: [
    { areaPx: 5000, weightKg: 0.97 }, { areaPx: 6000, weightKg: 1.27 }, { areaPx: 6500, weightKg: 1.43 },
    { areaPx: 7000, weightKg: 1.6 }, { areaPx: 8000, weightKg: 1.95 },
  ] },
});
check('re-calibrate accepted', recal.status, 200);
check('re-calibrate: status calibrated', recal.json?.status, 'calibrated');
truthy('re-calibrate: k changed (old ' + firstK.toFixed(6) + ' -> new ' + recal.json.k.toFixed(6) + ')', recal.json.k !== firstK);
const rows = await dbx.calibration.findMany({ where: { flockId: flockA.id } });
check('exactly one calibration row for flock', rows.length, 1);
truthy('stored row holds the NEW fit', Math.abs(rows[0].k - recal.json.k) < 1e-9);
const recalScan = await scan(flockA.id, [6000, 7000, 5200], jar);
truthy('re-calibrated scan ~10% heavier (avg ' + recalScan.json?.avgWeight + ')', recalScan.json?.avgWeight > calScan.json.avgWeight * 1.05);

console.log(`\nTEACH-MODE RESULT: ${PASS} passed, ${FAIL} failed`);

// --- cleanup attacker fixture (same pattern as security-smoke/phase0 suite) ---
await dbx.session.deleteMany({ where: { userId: atkUser.id } });
await dbx.user.delete({ where: { id: atkUser.id } });
await dbx.farm.delete({ where: { id: atkFarm.id } });
await dbx.$disconnect();
process.exit(FAIL ? 1 : 0);
