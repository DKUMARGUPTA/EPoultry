// TaulCam v7 seed — SaaS demo: super admin + demo farm (PRO) with flocks,
// entries, vaccines, analyses, egg records, health & audio scans.
//
// Audit C5 fix — production-safe seeding:
//   • NODE_ENV=production refuses to run unless SEED_DEMO=1 (hosted demo
//     content) or FORCE_SEED=1 (deliberate platform-admin reset).
//   • Demo farm/flocks/users are seeded ONLY when demo mode is on. They are
//     never created in a production seed by accident.
//   • The SUPER_ADMIN password never defaults to a known value in production:
//     it comes from SUPER_ADMIN_PASSWORD or is randomly generated and printed
//     once to the server console.
//   • Code-reviewer S1 guard: production re-runs never wipe existing data.
//     If any user already exists, seeding refuses unless FORCE_SEED=1 (the
//     explicit platform-admin reset escape hatch).
import crypto from 'crypto';
import { PrismaClient } from '@prisma/client';
import { getExpectedWeight } from '../lib/growth.js';
import { hashPassword } from '../lib/auth.node.js';

const db = new PrismaClient();
const DAY = 86400000;
const r2 = (v) => Math.round(v * 100) / 100;

const IS_PROD = process.env.NODE_ENV === 'production';
// Dev default: demo data ON (same as before). Prod: OFF unless SEED_DEMO=1.
const WANT_DEMO = process.env.SEED_DEMO === '1' || (!IS_PROD && process.env.SEED_DEMO !== '0');
if (IS_PROD && !WANT_DEMO && process.env.FORCE_SEED !== '1') {
  console.error(
    'Refusing to seed in production. Set SEED_DEMO=1 (hosted demo content) or FORCE_SEED=1 (platform admin reset, no demo accounts).'
  );
  process.exit(1);
}

function mortalitySeries(days, day1, day2, day3, normal) {
  const arr = [];
  for (let d = 1; d <= days; d++) {
    if (d === 1) arr.push(day1);
    else if (d === 2) arr.push(day2);
    else if (d === 3) arr.push(day3);
    else arr.push(normal[Math.floor(Math.random() * normal.length)]);
  }
  return arr;
}

async function main() {
  console.log('Seeding TaulCam v7 (SaaS demo)…');
  // Code-reviewer S1 guard — non-destructive re-seed: production databases
  // accumulate real farms/users after go-live; a casual re-run of this seed
  // must never delete them. FORCE_SEED=1 remains the deliberate reset path.
  if (IS_PROD && process.env.FORCE_SEED !== '1') {
    let existingUsers = 0;
    try { existingUsers = await db.user.count(); } catch { /* fresh DB without tables yet */ }
    if (existingUsers > 0) {
      console.error(
        `Refusing destructive re-seed: ${existingUsers} user(s) already exist in this database. ` +
        'Set FORCE_SEED=1 to deliberately reset the whole database (ALL farms, users and data are wiped).'
      );
      process.exit(1);
    }
  }
  await db.trainingSample.deleteMany({});
  await db.activityLog.deleteMany({});
  await db.audioScan.deleteMany({});
  await db.diseaseScan.deleteMany({});
  await db.eggRecord.deleteMany({});
  await db.session.deleteMany({});
  await db.analysisResult.deleteMany({});
  await db.vaccineTask.deleteMany({});
  await db.feedPhase.deleteMany({});
  await db.dailyEntry.deleteMany({});
  await db.flock.deleteMany({});
  await db.shed.deleteMany({});
  await db.user.deleteMany({});
  await db.farm.deleteMany({});
  await db.appSetting.deleteMany({});
  // Reset autoincrement counters so ids start at 1 (demo determinism)
  for (const t of ['Farm', 'User', 'Session', 'Shed', 'Flock', 'DailyEntry', 'AnalysisResult', 'VaccineTask', 'FeedPhase', 'DiseaseScan', 'AudioScan', 'EggRecord', 'TrainingSample', 'ActivityLog']) {
    await db.$executeRawUnsafe(`DELETE FROM sqlite_sequence WHERE name = '${t}'`).catch(() => {});
  }

  // ---------------- Platform super admin (owner) ----------------
  // Owner account: araj.dkg@gmail.com is the platform owner (SUPER_ADMIN).
  // Password: env-provided, or randomly generated in production (printed once).
  // The old hard-coded super123 is dev-only now.
  const superEmail = (process.env.SUPER_ADMIN_EMAIL || 'araj.dkg@gmail.com').trim().toLowerCase();
  const superName = (process.env.SUPER_ADMIN_NAME || 'Araj (Platform Owner)').trim();
  let superPassword = process.env.SUPER_ADMIN_PASSWORD;
  if (!superPassword) {
    if (IS_PROD) {
      superPassword = crypto.randomBytes(18).toString('base64url');
      console.log('\n=== SUPER ADMIN (one-time print — store it now) ===');
      console.log(`  email: ${superEmail}`);
      console.log(`  password: ${superPassword}`);
      console.log('===================================================\n');
    } else {
      superPassword = 'super123'; // local dev convenience only
    }
  }
  if (superPassword.length < 8 || !/[A-Za-z]/.test(superPassword) || !/\d/.test(superPassword)) {
    console.error('SUPER_ADMIN_PASSWORD must be at least 8 characters with letters and numbers.');
    process.exit(1);
  }
  await db.user.create({
    data: {
      name: superName, email: superEmail,
      passwordHash: hashPassword(superPassword), role: 'SUPER_ADMIN',
    },
  });

  // ---------------- Platform default settings (global rows) ----------------
  await db.appSetting.createMany({
    data: [
      { key: 'aiProvider', value: 'builtin', farmId: null },
      { key: 'aiEndpoint', value: '', farmId: null },
      { key: 'aiModel', value: '', farmId: null },
      { key: 'aiTimeoutMs', value: '15000', farmId: null },
      { key: 'aiFecalEndpoint', value: '', farmId: null },
      { key: 'aiAudioEndpoint', value: '', farmId: null },
    ],
  });

  // ---------------- Demo content (hosted demo / local dev only) ----------------
  if (!WANT_DEMO) {
    console.log('Seed complete: platform super admin + default settings only (demo farm skipped — set SEED_DEMO=1).');
    return;
  }

  // ---------------- Demo farm (PRO) ----------------
  const farm = await db.farm.create({
    data: {
      name: 'Green Valley Poultry Farms', ownerName: 'Ramesh Kumar',
      phone: '+91 98765 43210', city: 'Namakkal, Tamil Nadu', plan: 'PRO',
    },
  });

  await db.user.createMany({
    data: [
      { farmId: farm.id, name: 'Ramesh Kumar', email: 'farmer@taulcam.app', passwordHash: hashPassword('demo123'), role: 'FARM_ADMIN', phone: '+91 98765 43210' },
      { farmId: farm.id, name: 'Suresh (Shed Worker)', email: 'worker@taulcam.app', passwordHash: hashPassword('worker123'), role: 'FARMER' },
    ],
  });

  const shedA = await db.shed.create({ data: { farmId: farm.id, name: 'Shed A', capacity: 5200, areaM2: 480, notes: 'Tunnel ventilated · 4 fans · 2 coolers · 24 feeders' } });
  const shedB = await db.shed.create({ data: { farmId: farm.id, name: 'Shed B', capacity: 3400, areaM2: 340, notes: 'Cross ventilated · 16 feeders · nipple line x4' } });

  // ---------------- Flock 1: Cobb 430 Y, day 26 — standard practice (PS 10d + full template) ----------------
  const start1 = new Date(Date.now() - 25 * DAY);
  const mort1 = mortalitySeries(26, 22, 10, 7, [2, 3, 3, 4, 2, 5]);
  const flock1 = await db.flock.create({
    data: {
      code: 'FLC-2026-001', farmId: farm.id, breed: 'Cobb430Y', shedId: shedA.id,
      startDate: start1, chickCount: 5000, chickCost: 38, status: 'ACTIVE',
      notes: 'Mixed sex · Vital Pax starter feed', vaccinationMode: 'TEMPLATE',
      feedPhases: {
        create: [
          { feedType: 'Pre-Starter', startDay: 1, endDay: 10, note: 'Integrator crumble' },
          { feedType: 'Starter', startDay: 11, endDay: 24 },
          { feedType: 'Grower', startDay: 25, endDay: 35 },
          { feedType: 'Finisher', startDay: 36, endDay: null },
        ],
      },
    },
  });

  let alive1 = 5000;
  for (let d = 1; d <= 26; d++) {
    const m = mort1[d - 1];
    alive1 -= m;
    const W = (x) => getExpectedWeight('Cobb430Y', x).mixed;
    const gain = Math.max(0, W(d) - W(d - 1));
    const feedPerBird = gain * (1.18 + d * 0.02) + 0.004; // age-based daily FCR model (matches lib/performance.js dailyFCR)
    const date = new Date(start1.getTime() + (d - 1) * DAY);
    const isSample = [7, 14, 21, 25].includes(d);
    const avg = isSample ? r2(W(d) * (0.98 + Math.random() * 0.04)) : null;
    await db.dailyEntry.create({
      data: {
        flockId: flock1.id, date, dayNumber: d, mortality: m,
        feedKg: r2(feedPerBird * alive1),
        waterL: r2(feedPerBird * alive1 * 1.9),
        avgWeight: avg,
        minWeight: avg ? r2(avg * 0.82) : null,
        maxWeight: avg ? r2(avg * 1.18) : null,
        tempC: d <= 7 ? 33.5 : d <= 14 ? 31 : d <= 21 ? 29 : 27.5,
        notes: d === 1 ? 'Chick placement — litter 2 inch rice husk' : d === 14 ? 'Feed change: starter → grower' : null,
      },
    });
  }

  const v1 = [
    { dayNumber: 1, vaccine: "Marek's Disease (HVT)", method: 'Injection', dose: '0.2 ml sub-cutaneous', note: 'Usually given at hatchery' },
    { dayNumber: 3, vaccine: 'Newcastle + Bronchitis (ND-IB)', method: 'Eye drop', dose: '1 drop per bird', note: 'Lasota + H120 strain' },
    { dayNumber: 7, vaccine: 'IBD / Gumboro (first dose)', method: 'Drinking water', dose: '1 dose per bird', note: 'Withhold water 2 hrs before' },
    { dayNumber: 14, vaccine: 'IBD / Gumboro (booster)', method: 'Drinking water', dose: '1 dose per bird', note: 'Withhold water 2 hrs before' },
    { dayNumber: 21, vaccine: 'Newcastle (Lasota booster)', method: 'Drinking water', dose: '1 dose per bird', note: 'Withhold water 2 hrs before' },
    { dayNumber: 28, vaccine: 'Fowl Pox (if area risk)', method: 'Wing web', dose: '0.01 ml', note: 'Optional — as per vet advice' },
  ];
  for (const v of v1) {
    const due = new Date(start1.getTime() + (v.dayNumber - 1) * DAY);
    await db.vaccineTask.create({
      data: {
        flockId: flock1.id, dayNumber: v.dayNumber, vaccine: v.vaccine, method: v.method, dose: v.dose, notes: v.note,
        dueDate: due,
        status: v.dayNumber <= 21 ? 'DONE' : 'PENDING',
        doneAt: v.dayNumber <= 21 ? due : null,
      },
    });
  }

  await db.analysisResult.create({
    data: {
      flockId: flock1.id, birdCount: 34, avgWeight: 1.27, minWeight: 0.98, maxWeight: 1.55,
      uniformity: 88.2, cvPercent: 9.6, smallCount: 3, riskLevel: 'Low',
      engine: 'builtin-heuristic-v2',
      recommendations: JSON.stringify([
        'Good uniformity (88%). Maintain the current feed, water and ventilation program.',
        'Low mortality risk profile. Continue the standard management program.',
        'Weight is on target (1.27 kg vs 1.25 kg). Proceed with the standard growth plan.',
      ]),
      birdDetails: '[]',
      createdAt: new Date(Date.now() - 1 * DAY),
    },
  });

  // ---------------- Flock 2: Ross 308, day 12 — extended PS 14d + custom minimal vaccination ----------------
  const start2 = new Date(Date.now() - 11 * DAY);
  const mort2 = mortalitySeries(12, 14, 6, 5, [2, 2, 3, 2, 4]);
  const flock2 = await db.flock.create({
    data: {
      code: 'FLC-2026-002', farmId: farm.id, breed: 'Ross308', shedId: shedB.id,
      startDate: start2, chickCount: 3000, chickCost: 40, status: 'ACTIVE',
      notes: 'Mixed sex · extended pre-starter practice', vaccinationMode: 'CUSTOM',
      feedPhases: {
        create: [
          { feedType: 'Pre-Starter', startDay: 1, endDay: 14, note: 'Extended PS — winter brooding' },
          { feedType: 'Starter', startDay: 15, endDay: 27 },
          { feedType: 'Grower', startDay: 28, endDay: 38 },
          { feedType: 'Finisher', startDay: 39, endDay: null },
        ],
      },
    },
  });

  let alive2 = 3000;
  for (let d = 1; d <= 12; d++) {
    const m = mort2[d - 1];
    alive2 -= m;
    const W = (x) => getExpectedWeight('Ross308', x).mixed;
    const gain = Math.max(0, W(d) - W(d - 1));
    const feedPerBird = gain * (1.18 + d * 0.02) + 0.004; // age-based daily FCR model (matches lib/performance.js dailyFCR)
    const date = new Date(start2.getTime() + (d - 1) * DAY);
    const avg = d === 7 ? r2(W(7) * (0.98 + Math.random() * 0.04)) : null;
    await db.dailyEntry.create({
      data: {
        flockId: flock2.id, date, dayNumber: d, mortality: m,
        feedKg: r2(feedPerBird * alive2),
        waterL: r2(feedPerBird * alive2 * 1.9),
        avgWeight: avg,
        minWeight: avg ? r2(avg * 0.84) : null,
        maxWeight: avg ? r2(avg * 1.16) : null,
        tempC: d <= 5 ? 34 : d <= 10 ? 32 : 30.5,
        notes: d === 1 ? 'Chick placement' : null,
      },
    });
  }

  const v2 = [
    { dayNumber: 3, vaccine: 'Newcastle + Bronchitis (ND-IB)', method: 'Eye drop', dose: '1 drop per bird', note: 'Lasota + H120 strain', status: 'SKIPPED', reason: 'Vet advised skip — closed shed, low-risk area' },
    { dayNumber: 7, vaccine: 'IBD / Gumboro (first dose)', method: 'Drinking water', dose: '1 dose per bird', note: 'Withhold water 2 hrs before', status: 'DONE' },
    { dayNumber: 14, vaccine: 'IBD / Gumboro (booster)', method: 'Drinking water', dose: '1 dose per bird', note: 'Withhold water 2 hrs before', status: 'PENDING' },
    { dayNumber: 21, vaccine: 'Newcastle (Lasota booster)', method: 'Drinking water', dose: '1 dose per bird', note: 'Withhold water 2 hrs before', status: 'PENDING' },
  ];
  for (const v of v2) {
    const due = new Date(start2.getTime() + (v.dayNumber - 1) * DAY);
    await db.vaccineTask.create({
      data: {
        flockId: flock2.id, dayNumber: v.dayNumber, vaccine: v.vaccine, method: v.method, dose: v.dose, notes: v.note,
        dueDate: due,
        status: v.status,
        doneAt: v.status === 'DONE' ? due : null,
        skippedReason: v.reason || null,
      },
    });
  }

  await db.analysisResult.create({
    data: {
      flockId: flock2.id, birdCount: 22, avgWeight: 0.41, minWeight: 0.33, maxWeight: 0.49,
      uniformity: 85.7, cvPercent: 10.8, smallCount: 2, riskLevel: 'Low',
      engine: 'builtin-heuristic-v2',
      recommendations: JSON.stringify([
        'Good uniformity (86%). Maintain the current feed, water and ventilation program.',
        'Low mortality risk profile. Continue the standard management program.',
        'Weight is on target (0.41 kg vs 0.41 kg). Proceed with the standard growth plan.',
      ]),
      birdDetails: '[]',
      createdAt: new Date(Date.now() - 2 * DAY),
    },
  });

  // ---------------- Flock 3: Cobb 430 Y, day 6 — no vaccination (biosecurity-only), economy 3-phase ----------------
  const start3 = new Date(Date.now() - 5 * DAY);
  const mort3 = mortalitySeries(6, 9, 4, 3, [1, 2, 2, 3]);
  const flock3 = await db.flock.create({
    data: {
      code: 'FLC-2026-003', farmId: farm.id, breed: 'Cobb430Y', shedId: shedB.id,
      startDate: start3, chickCount: 2000, chickCost: 36, status: 'ACTIVE',
      notes: 'Own-mix feed · biosecurity-only program', vaccinationMode: 'NONE',
      feedPhases: {
        create: [
          { feedType: 'Starter', startDay: 1, endDay: 21, note: 'No separate pre-starter — home mix' },
          { feedType: 'Grower', startDay: 22, endDay: 35 },
          { feedType: 'Finisher', startDay: 36, endDay: null },
        ],
      },
    },
  });

  let alive3 = 2000;
  for (let d = 1; d <= 6; d++) {
    const m = mort3[d - 1];
    alive3 -= m;
    const W = (x) => getExpectedWeight('Cobb430Y', x).mixed;
    const gain = Math.max(0, W(d) - W(d - 1));
    const feedPerBird = gain * (1.18 + d * 0.02) + 0.004; // age-based daily FCR model (matches lib/performance.js dailyFCR)
    const date = new Date(start3.getTime() + (d - 1) * DAY);
    const avg = d === 5 ? r2(W(5) * (0.98 + Math.random() * 0.04)) : null;
    await db.dailyEntry.create({
      data: {
        flockId: flock3.id, date, dayNumber: d, mortality: m,
        feedKg: r2(feedPerBird * alive3),
        waterL: r2(feedPerBird * alive3 * 1.9),
        avgWeight: avg,
        tempC: d <= 5 ? 33.5 : 32,
        notes: d === 1 ? 'Chick placement — strict footbath protocol' : null,
      },
    });
  }

  // ---------------- Egg production (layer unit, last 14 days) ----------------
  const EGG_PRICE = { small: 3.4, medium: 4.1, large: 4.6, xl: 5.2 };
  for (let i = 13; i >= 0; i--) {
    const date = new Date(); date.setHours(0, 0, 0, 0); date.setDate(date.getDate() - i);
    const collected = 1180 + Math.round(Math.random() * 90);
    const broken = Math.round(collected * (0.01 + Math.random() * 0.02));
    const small = Math.round(collected * 0.08);
    const medium = Math.round(collected * 0.27);
    const large = Math.round(collected * 0.45);
    const xl = Math.max(0, collected - broken - small - medium - large);
    await db.eggRecord.create({
      data: { farmId: farm.id, date, collected, broken, small, medium, large, xl, notes: i === 0 ? 'Layer unit — 1,500 hens, 48 weeks age' : null },
    });
  }
  void EGG_PRICE;

  // ---------------- Health & audio scan history ----------------
  await db.diseaseScan.createMany({
    data: [
      { farmId: farm.id, flockId: flock1.id, prediction: 'Healthy', confidence: 78.4, probabilities: JSON.stringify({ Healthy: 78.4, Coccidiosis: 8.1, Salmonella: 6.2, Newcastle: 7.3 }), severity: 'Low', action: 'No action needed. Keep monitoring.', engine: 'builtin-fecal-v1', createdAt: new Date(Date.now() - 3 * DAY) },
      { farmId: farm.id, flockId: flock2.id, prediction: 'Coccidiosis', confidence: 61.9, probabilities: JSON.stringify({ Healthy: 22.5, Coccidiosis: 61.9, Salmonella: 8.4, Newcastle: 7.2 }), severity: 'High', action: 'Likely coccidiosis: isolate affected birds, keep litter dry, start an anticoccidial course as per your vet.', engine: 'builtin-fecal-v1', createdAt: new Date(Date.now() - 1 * DAY) },
    ],
  });
  await db.audioScan.createMany({
    data: [
      { farmId: farm.id, flockId: flock1.id, stressScore: 24, alertLevel: 'Low', stats: JSON.stringify({ durationSec: 24.2, rms: 0.092, peakRate: 7, zcr: 0.12, silenceRatio: 0.41 }), engine: 'builtin-audio-v1', createdAt: new Date(Date.now() - 2 * DAY) },
      { farmId: farm.id, flockId: flock1.id, stressScore: 68, alertLevel: 'High', stats: JSON.stringify({ durationSec: 18.4, rms: 0.21, peakRate: 42, zcr: 0.27, silenceRatio: 0.12 }), engine: 'builtin-audio-v1', createdAt: new Date(Date.now() - 4 * 3600000) },
    ],
  });
  await db.trainingSample.createMany({
    data: [
      { flockId: flock1.id, birdCount: 34, avgWeight: 1.24, breed: 'Cobb430Y', age: 26, source: 'analyzer' },
      { flockId: flock2.id, birdCount: 22, avgWeight: 0.41, breed: 'Ross308', age: 12, source: 'analyzer' },
    ],
  });

  await db.activityLog.createMany({
    data: [
      { farmId: farm.id, farmName: farm.name, userId: null, actor: 'Ramesh Kumar', action: 'flock.create', detail: 'FLC-2026-001 · Cobb430Y · 5000 chicks', createdAt: new Date(Date.now() - 25 * DAY) },
      { farmId: farm.id, farmName: farm.name, userId: null, actor: 'Ramesh Kumar', action: 'scan.weight', detail: 'FLC-2026-001 · 34 birds · avg 1.27 kg', createdAt: new Date(Date.now() - 1 * DAY) },
      { farmId: farm.id, farmName: farm.name, userId: null, actor: 'Suresh (Shed Worker)', action: 'entry.add', detail: 'FLC-2026-001 day 26 · mortality 3 · feed 451 kg', createdAt: new Date(Date.now() - 0.5 * DAY) },
      { farmId: farm.id, farmName: farm.name, userId: null, actor: 'Ramesh Kumar', action: 'scan.fecal', detail: 'Coccidiosis (61.9%)', createdAt: new Date(Date.now() - 1 * DAY) },
      { farmId: farm.id, farmName: farm.name, userId: null, actor: 'Ramesh Kumar', action: 'scan.audio', detail: 'stress 68/100 (High)', createdAt: new Date(Date.now() - 4 * 3600000) },
    ],
  });

  console.log('Seed complete: 1 farm (PRO), 3 users, 2 sheds, 3 flocks (standard / extended-PS custom / biosecurity-only), eggs, scans.');
}

main().catch((e) => { console.error(e); process.exit(1); }).finally(() => db.$disconnect());
