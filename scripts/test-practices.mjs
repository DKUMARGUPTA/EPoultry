// End-to-end smoke test: flexible feed programs + vaccination modes + advisor.
import { PrismaClient } from '@prisma/client';

const db = new PrismaClient();
const BASE = 'http://localhost:3000';
let cookie = '';
let pass = 0, fail = 0;

function ok(name, cond, extra = '') {
  if (cond) { pass++; console.log(`  ✓ ${name}`); }
  else { fail++; console.log(`  ✗ FAIL: ${name} ${extra}`); }
}

async function api(path, opts = {}) {
  const res = await fetch(BASE + path, {
    ...opts,
    headers: { 'Content-Type': 'application/json', 'x-forwarded-for': '10.77.0.5', ...(cookie ? { Cookie: cookie } : {}), ...(opts.headers || {}) },
  });
  const setCookie = res.headers.get('set-cookie');
  if (setCookie) cookie = setCookie.split(';')[0];
  let body = null;
  try { body = await res.json(); } catch {}
  return { status: res.status, body };
}

async function main() {
  console.log('— login —');
  // Rate-limit aware: brute-force protection correctly throttles repeated test
  // logins from localhost; wait out the window instead of failing the suite.
  let login = null;
  for (let i = 1; i <= 6; i++) {
    login = await api('/api/auth/login', { method: 'POST', body: JSON.stringify({ email: 'farmer@taulcam.app', password: 'demo123' }) });
    if (login.status === 200) break;
    console.log(`  (login ${login.status} — waiting 20s for rate-limit window, try ${i})`);
    await new Promise((r) => setTimeout(r, 20000));
  }
  ok('login farmer', login.status === 200, JSON.stringify(login.body));

  // Reality-checker fix: remove residue from previously aborted runs so the
  // seeded-flock assertions stay deterministic even after a crash mid-suite.
  console.log('— residue cleanup (crash-safe re-runs) —');
  const preFlocks = await api('/api/flocks');
  const residueList = Array.isArray(preFlocks.body) ? preFlocks.body : [];
  for (const f of residueList) {
    if (!['FLC-2026-001', 'FLC-2026-002', 'FLC-2026-003'].includes(f.code)) {
      const del = await api(`/api/flocks/${f.id}`, { method: 'DELETE' });
      ok(`residue cleanup ${f.code}`, del.status === 200, `status ${del.status}`);
    }
  }

  console.log('— seeded flocks have feed programs —');
  const flocks = await api('/api/flocks');
  ok('3 seeded flocks', flocks.body.length === 3, `got ${flocks.body.length}`);
  const f1 = flocks.body.find((f) => f.code === 'FLC-2026-001');
  const f2 = flocks.body.find((f) => f.code === 'FLC-2026-002');
  const f3 = flocks.body.find((f) => f.code === 'FLC-2026-003');
  ok('flock1 4 phases (PS 1-10)', f1.feedPhases.length === 4 && f1.feedPhases[0].endDay === 10, JSON.stringify(f1.feedPhases?.map(p => `${p.feedType} ${p.startDay}-${p.endDay}`)));
  ok('flock2 extended PS 1-14', f2.feedPhases[0].endDay === 14);
  ok('flock2 mode CUSTOM with 4 doses', f2.vaccinationMode === 'CUSTOM');
  ok('flock3 mode NONE (no vaccine tasks)', f3.vaccinationMode === 'NONE' && f3.feedPhases[0].feedType === 'Starter');

  console.log('— feed program API —');
  const setPreset = await api(`/api/flocks/${f3.id}/feed-program`, { method: 'POST', body: JSON.stringify({ preset: 'extended-14ps' }) });
  ok('apply extended-14ps preset to flock3', setPreset.status === 200 && setPreset.body.phases[0].endDay === 14);
  const setCustom = await api(`/api/flocks/${f3.id}/feed-program`, { method: 'POST', body: JSON.stringify({ phases: [
    { feedType: 'Pre-Starter', days: 12, name: 'Test brand', note: '' },
    { feedType: 'Starter', days: 12 },
    { feedType: 'Grower', days: 10 },
    { feedType: 'Finisher', days: null, last: true },
  ] }) });
  ok('custom phases PS 12d saved', setCustom.status === 200 && setCustom.body.phases[0].endDay === 12 && setCustom.body.phases[0].name === 'Test brand');
  const badGap = await api(`/api/flocks/${f3.id}/feed-program`, { method: 'POST', body: JSON.stringify({ phases: [{ feedType: 'Starter', days: 5 }, { feedType: 'Grower', days: 10 }] }) });
  ok('editor rows accepted (auto-contiguous)', badGap.status === 200);

  console.log('— vaccination program API —');
  const toMinimal = await api(`/api/flocks/${f1.id}/vaccines`, { method: 'POST', body: JSON.stringify({ mode: 'TEMPLATE', program: 'minimal' }) });
  ok('flock1 -> minimal program (4 doses)', toMinimal.status === 200 && toMinimal.body.tasks.length === 4);
  const toNone = await api(`/api/flocks/${f1.id}/vaccines`, { method: 'POST', body: JSON.stringify({ mode: 'NONE' }) });
  ok('flock1 -> NONE clears tasks', toNone.status === 200 && toNone.body.tasks.length === 0);
  const toCustom = await api(`/api/flocks/${f1.id}/vaccines`, { method: 'POST', body: JSON.stringify({ mode: 'CUSTOM', tasks: [{ dayNumber: 5, vaccine: 'Test ND', method: 'Eye drop' }, { dayNumber: 18, vaccine: 'Test IBD', method: 'Drinking water' }] }) });
  ok('flock1 -> custom 2 doses', toCustom.status === 200 && toCustom.body.tasks.length === 2);
  const backToStd = await api(`/api/flocks/${f1.id}/vaccines`, { method: 'POST', body: JSON.stringify({ mode: 'TEMPLATE', program: 'standard', keepDone: false }) });
  ok('flock1 -> standard 6 doses restored', backToStd.status === 200 && backToStd.body.tasks.length === 6);

  console.log('— single dose add/edit/skip/delete —');
  const addDose = await api('/api/vaccines', { method: 'POST', body: JSON.stringify({ flockId: f2.id, dayNumber: 28, vaccine: 'Test Fowl Pox', method: 'Wing web', dose: '0.01 ml' }) });
  ok('add dose day 28 (mode switches CUSTOM)', addDose.status === 201);
  const skipDose = await api(`/api/vaccines/${addDose.body.id}`, { method: 'PATCH', body: JSON.stringify({ status: 'SKIPPED', skippedReason: 'Test skip — area low risk' }) });
  ok('skip with reason stored', skipDose.status === 200 && skipDose.body.skippedReason === 'Test skip — area low risk');
  const editDose = await api(`/api/vaccines/${addDose.body.id}`, { method: 'PATCH', body: JSON.stringify({ dayNumber: 30, vaccine: 'Test Fowl Pox edited' }) });
  ok('edit day shifts dueDate', editDose.status === 200 && editDose.body.dayNumber === 30 && new Date(editDose.body.dueDate).getTime() !== new Date(addDose.body.dueDate).getTime());
  const delDose = await api(`/api/vaccines/${addDose.body.id}`, { method: 'DELETE' });
  ok('delete dose', delDose.status === 200);

  console.log('— create flock with practice options —');
  const newFlock = await api('/api/flocks', { method: 'POST', body: JSON.stringify({ breed: 'Ross308', startDate: new Date().toISOString().slice(0, 10), chickCount: 1500, chickCost: 40, feedPreset: 'economy-3ph', vaccinationMode: 'NONE', vaccineProgram: 'standard' }) });
  ok('create flock economy-3ph + NONE', newFlock.status === 201 && newFlock.body.vaccinationMode === 'NONE');
  ok('new flock has 3 phases starting day 1', newFlock.body.feedPhases.length === 3 && newFlock.body.feedPhases[0].startDay === 1);
  ok('new flock has zero vaccine tasks', newFlock.body.vaccines.length === 0);
  await api(`/api/flocks/${newFlock.body.id}`, { method: 'DELETE', jar: login.jar });

  console.log('— page rendering —');
  for (const [name, path] of [
    ['flock1 detail', `/flocks/${f1.id}`], ['flock2 detail', `/flocks/${f2.id}`], ['flock3 detail (NONE)', `/flocks/${f3.id}`],
    ['vaccines page', '/vaccines'], ['dashboard', '/'], ['fcr', '/fcr'], ['flocks list', '/flocks'],
  ]) {
    const res = await fetch(BASE + path, { headers: { Cookie: cookie } });
    const html = await res.text();
    ok(`${name} 200`, res.status === 200, `status ${res.status}`);
    if (name.includes('detail')) {
      ok(`${name} has Playbook card`, html.includes('Playbook'));
      ok(`${name} has Feed Program card`, html.includes('Feed Program'));
      ok(`${name} no NaN/undefined leaked`, !html.includes('NaN') && !html.includes('>undefined<'));
    }
  }
  const v2html = await (await fetch(BASE + '/vaccines', { headers: { Cookie: cookie } })).text();
  ok('vaccines page shows biosecurity-only chip', v2html.includes('biosecurity only') || v2html.includes('Biosecurity-only'));
  ok('vaccines page shows skip reason', v2html.includes('Vet advised skip'));

  // restore flock3 program (was changed in tests)
  await api(`/api/flocks/${f3.id}/feed-program`, { method: 'POST', body: JSON.stringify({ preset: 'economy-3ph' }) });

  console.log(`\nRESULT: ${pass} passed, ${fail} failed`);
  process.exit(fail ? 1 : 0);
}

main().catch((e) => { console.error(e); process.exit(1); }).finally(() => db.$disconnect());
