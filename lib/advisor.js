// ---------------------------------------------------------------------------
// TaulCam — Running Batch Advisor ("Today's Playbook").
// Turns the flock's own practices (feed phases, vaccination mode) + live
// records into a prioritized day-wise action list. This is what a farmer
// needs while the batch is running: what to do TODAY and what to watch.
// ---------------------------------------------------------------------------

import { getExpectedWeight } from '@/lib/growth';
import { idealTemp, expectedFeedPerBird, expectedFeedPerBirdOnDay } from '@/lib/performance';
import { phaseForDay, nextPhase, daysLeftInPhase, transitionPlan } from '@/lib/feed';

/** Day-range management tips — one knowledge base for the whole batch. */
const DAY_TIPS = [
  {
    from: 1, to: 3,
    tips: [
      'Brooding 33–34 °C at chick level. Check crop fill: 95%+ of chicks should have a full, soft crop 24 h after placement.',
      'Top-dress feed 4–6 times/day on chick paper/trays — early intake drives gut development for the whole batch.',
    ],
  },
  {
    from: 4, to: 7,
    tips: [
      'Target week-1 mortality < 1%. Weigh 100 birds on day 7 and log it — the growth curve needs this anchor.',
      'Remove chick trays/paper by day 3–4. Raise drinker lines so nipples are at chick-head height.',
    ],
  },
  {
    from: 8, to: 14,
    tips: [
      'Keep litter moisture under 30% — stir caked spots daily. Wet litter + high ammonia = respiratory trouble.',
      'If the IBD (Gumboro) water vaccine is due, withhold water 2 h before dosing so all birds drink quickly.',
    ],
  },
  {
    from: 15, to: 21,
    tips: [
      'Increase ventilation step by step as weight doubles — birds need ~0.5 m³/h airflow per kg live weight minimum.',
      'Day-21 weigh-in: if average is below the breed target, check feeder space (one pan per 40–50 birds) and water quality.',
    ],
  },
  {
    from: 22, to: 28,
    tips: [
      'Heat stress window begins — watch for panting after 2 pm; adjust fan/cooling before litter and feed suffer.',
      'Day-28 weigh-in and a feed-intake audit: intake should be near 110–120 g/bird/day at this age for Cobb/Ross.',
    ],
  },
  {
    from: 29, to: 35,
    tips: [
      'Peak intake period — this is where FCR is won or lost. Keep feed fresh (≤ 7-day stock), no fines buildup.',
      'Night check: birds spread evenly, not huddling. Mortality spike at night usually means ventilation or heat issue.',
    ],
  },
  {
    from: 36, to: 44,
    tips: [
      'Finisher phase — plan sale logistics now: weigh empty trolleys, agree market price, book transport.',
      'If any antibiotics were used, respect the withdrawal period before sale.',
    ],
  },
  {
    from: 45, to: 70,
    tips: [
      'Extended batch — big birds eat more per kg of gain; FCR climbs ~0.02/week. Review whether holding longer still pays.',
    ],
  },
];

/** Rotating daily biosecurity tasks for unvaccinated flocks (7-day cycle). */
export const BIOSECURITY_CYCLE = [
  'Refresh the footbath at the shed entry — check disinfectant concentration and water level.',
  'Sanitize drinker lines: flush and verify 2–3 ppm chlorine at the farthest nipple.',
  'Walk the perimeter: seal wild-bird entry points, remove feed spills, check rodent bait stations.',
  'Litter audit: moisture < 30%, remove caked patches, sniff for ammonia at bird level.',
  'Spray approved disinfectant on tools, doors, entrance and equipment stores.',
  'Dead-bird protocol: collect, record count + suspected cause, dispose by burial/incineration — never leave in the shed.',
  'Visitor & vehicle control: no entry without boots + spray; log every visitor.',
];

function tipsForDay(day) {
  const band = DAY_TIPS.find((t) => day >= t.from && day <= t.to);
  return band ? band.tips : ['Maintain daily routine: feed freshness, water lines, litter condition, and the evening mortality count.'];
}

/**
 * Build the full advisory for one flock.
 * All inputs are DB rows (flock incl. feedPhases, entries, vaccines).
 */
export function buildBatchAdvisory({ flock, entries, vaccines, today = new Date() }) {
  if (!flock) return null;
  const start = new Date(flock.startDate).setHours(0, 0, 0, 0);
  const day = Math.max(1, Math.floor((new Date(today).setHours(0, 0, 0, 0) - start) / 86400000) + 1);
  const sorted = [...entries].sort((a, b) => a.dayNumber - b.dayNumber);
  const dead = sorted.reduce((a, e) => a + e.mortality, 0);
  const alive = Math.max(0, flock.chickCount - dead);
  const W = (d) => getExpectedWeight(flock.breed, d).mixed;

  const actions = []; // prioritized today-actions
  const alerts = [];  // deviation alerts

  // ---- 1) Feed phase context ----
  const phases = [...(flock.feedPhases || [])].sort((a, b) => a.startDay - b.startDay);
  const { phase } = phaseForDay(phases, day);
  const upcoming = nextPhase(phases, day);
  const daysLeft = daysLeftInPhase(phase, day);
  let transition = null;
  if (upcoming && daysLeft != null && daysLeft <= 3) {
    transition = { ...transitionPlan(phase, upcoming), startsIn: upcoming.startDay - day };
    actions.push({
      level: 'warn',
      tag: 'Feed change',
      text: `${transition.title} — starts in ${transition.startsIn === 0 ? 'TODAY' : `${transition.startsIn} day(s)`}. Order ${upcoming.feedType} now if not stocked.`,
    });
  } else if (upcoming && daysLeft != null && daysLeft <= 6) {
    actions.push({
      level: 'info',
      tag: 'Feed stock',
      text: `${phase.feedType} ends day ${phase.endDay} (${daysLeft} days left). Ensure ${upcoming.feedType} stock arrives before day ${upcoming.startDay}.`,
    });
  }

  // ---- 2) Vaccination context ----
  const mode = flock.vaccinationMode || 'TEMPLATE';
  const nowT = new Date(today).setHours(0, 0, 0, 0);
  const dueToday = (vaccines || []).filter((v) => v.status === 'PENDING' && new Date(v.dueDate).setHours(0, 0, 0, 0) === nowT);
  const overdue = (vaccines || []).filter((v) => v.status === 'PENDING' && new Date(v.dueDate).setHours(0, 0, 0, 0) < nowT);
  const next7 = (vaccines || [])
    .filter((v) => v.status === 'PENDING' && new Date(v.dueDate).setHours(0, 0, 0, 0) > nowT && new Date(v.dueDate).setHours(0, 0, 0, 0) <= nowT + 7 * 86400000)
    .sort((a, b) => a.dueDate - b.dueDate);
  const skippedRecently = (vaccines || []).filter((v) => v.status === 'SKIPPED');

  let biosecurityToday = null;
  if (mode === 'NONE') {
    biosecurityToday = { index: (day - 1) % BIOSECURITY_CYCLE.length, text: BIOSECURITY_CYCLE[(day - 1) % BIOSECURITY_CYCLE.length] };
    actions.push({
      level: 'info',
      tag: 'Biosecurity',
      text: `Unvaccinated batch — today's biosecurity task: ${biosecurityToday.text}`,
    });
    if (day >= 10 && day <= 35) {
      actions.push({
        level: 'warn',
        tag: 'Watch for ND/IBD',
        text: 'No vaccination program: watch daily for gasping, twisted necks, green droppings or a sudden mortality spike — isolate, record and call your vet immediately if seen.',
      });
    }
  } else {
    for (const v of overdue.slice(0, 3)) {
      actions.push({ level: 'bad', tag: 'Overdue vaccine', text: `Day ${v.dayNumber} ${v.vaccine} (${v.method}) is overdue — give it now unless your vet says otherwise.` });
    }
    for (const v of dueToday.slice(0, 2)) {
      actions.push({ level: 'warn', tag: 'Vaccine today', text: `Day ${v.dayNumber} ${v.vaccine} (${v.method}) is due today — ${v.notes || 'follow the dose instructions'}.` });
    }
    if (next7[0]) {
      actions.push({ level: 'info', tag: 'Coming up', text: `Next: day ${next7[0].dayNumber} ${next7[0].vaccine} on ${new Date(next7[0].dueDate).toLocaleDateString('en-IN', { day: '2-digit', month: 'short' })}.` });
    }
    if (skippedRecently.length) {
      const noReason = skippedRecently.filter((v) => !v.skippedReason).length;
      alerts.push({
        level: skippedRecently.length >= 2 ? 'warn' : 'info',
        text: `${skippedRecently.length} vaccine dose(s) skipped${noReason ? ` — ${noReason} without a recorded reason` : ''}. Skipped doses raise disease risk; keep biosecurity strict and watch for symptoms.`,
      });
    }
  }

  // ---- 3) Deviation alerts from records ----
  const recent = sorted.slice(-3);
  if (recent.length === 3) {
    const expectedFeed = recent.reduce((a, e) => {
      return a + expectedFeedPerBirdOnDay(flock.breed, e.dayNumber) * Math.max(1, alive);
    }, 0);
    const actualFeed = recent.reduce((a, e) => a + (e.feedKg || 0), 0);
    if (expectedFeed > 0) {
      const dev = (actualFeed - expectedFeed) / expectedFeed;
      if (dev < -0.12) alerts.push({ level: dev < -0.25 ? 'bad' : 'warn', text: `Feed intake ${Math.abs(dev * 100).toFixed(0)}% below plan for 3 days — check feeders, temperature, water and disease signs first.` });
      else if (dev > 0.2) alerts.push({ level: 'info', text: `Feed intake ${Math.round(dev * 100)}% above plan for 3 days — watch feed wastage and FCR; verify pan depth and timings.` });
    }
  }
  const week = sorted.filter((e) => e.dayNumber > day - 7);
  const weekMort = week.reduce((a, e) => a + e.mortality, 0);
  const weekRate = alive ? (weekMort / alive) * 100 : 0;
  if (weekRate > 1.4) {
    alerts.push({ level: weekRate > 2.5 ? 'bad' : 'warn', text: `Mortality accelerating: ${weekMort} birds in 7 days (${weekRate.toFixed(1)}% of alive). Post-mortem a few birds if it continues.` });
  }
  const lastW = [...sorted].reverse().find((e) => e.avgWeight);
  if (lastW) {
    const gap = (lastW.avgWeight - W(lastW.dayNumber)) / W(lastW.dayNumber);
    if (gap < -0.08) alerts.push({ level: gap < -0.15 ? 'bad' : 'warn', text: `Day-${lastW.dayNumber} average weight ${lastW.avgWeight} kg is ${(gap * 100).toFixed(0)}% below the breed target (${W(lastW.dayNumber).toFixed(2)} kg) — review intake, temperature and litter.` });
    else if (gap > 0.08) alerts.push({ level: 'info', text: `Weight is ${Math.round(gap * 100)}% above target — growth strong; keep water pace up in hot spells.` });
  }
  const waterFeed = sorted.slice(-3).reduce((a, e) => a + (e.waterL || 0), 0) / Math.max(1, sorted.slice(-3).reduce((a, e) => a + (e.feedKg || 0), 0));
  if (isFinite(waterFeed) && waterFeed > 0 && (waterFeed > 2.6 || waterFeed < 1.4)) {
    alerts.push({ level: waterFeed > 3 ? 'bad' : 'warn', text: `Water:feed ratio is ${waterFeed.toFixed(2)} (normal 1.8–2.0) — ${waterFeed > 2.6 ? 'sudden water spike can mean heat stress or disease' : 'low water intake risks impaction; check nipple flow and line height'}.` });
  }
  const temps = sorted.slice(-3).filter((e) => e.tempC != null);
  if (temps.length) {
    const dev = temps.reduce((a, e) => a + Math.abs(e.tempC - idealTemp(e.dayNumber)), 0) / temps.length;
    if (dev > 2) alerts.push({ level: 'warn', text: `House temperature off the ideal curve by ~${dev.toFixed(1)} °C (target now ≈ ${idealTemp(day)} °C) — verify thermostat and ventilation.` });
  }

  for (const a of alerts) actions.push({ ...a, tag: 'Watch' });

  // ---- 4) Day-specific management tips ----
  const tips = tipsForDay(day);

  // ---- 5) Practice comparison notes (farmer's way vs common ways) ----
  const practice = [];
  if (mode === 'NONE') {
    practice.push({ kind: 'warn', text: 'This batch has NO vaccination program. Many outbreaks in unvaccinated backyard/commercial flocks come from neighbouring farms via air, water and visitors — strict daily biosecurity is your only shield. Review the decision with your vet at the next visit.' });
  } else if (mode === 'CUSTOM') {
    practice.push({ kind: 'info', text: `Custom vaccination program with ${vaccines.length} dose(s)${skippedRecently.length ? ` (${skippedRecently.length} skipped)` : ''}. Compare coverage: most farms protect against Newcastle + IBD at minimum.` });
  }
  if (phase?.endDay && phase.feedType === 'Pre-Starter') {
    practice.push({ kind: 'info', text: `Your Pre-Starter runs till day ${phase.endDay}. Both day-10 and day-14 switches are common — the day-14 route costs more but supports weak chicks; watch the Starter changeover around day ${phase.endDay + 1}.` });
  }

  // ---- 6) Today's targets ----
  const feedPerBirdToday = expectedFeedPerBirdOnDay(flock.breed, day);
  const targets = {
    day,
    expectedKg: W(day),
    feedPerBirdG: Math.round(feedPerBirdToday * 1000),
    feedTotalKg: Math.round((feedPerBirdToday * Math.max(1, alive)) / 10) * 10,
    waterTotalL: Math.round((feedPerBirdToday * 1.9 * Math.max(1, alive)) / 10) * 10,
    tempC: idealTemp(day),
    alive,
  };

  const order = { bad: 0, warn: 1, info: 2 };
  actions.sort((a, b) => (order[a.level] ?? 3) - (order[b.level] ?? 3));

  return {
    day, mode, alive,
    phase, daysLeft, upcoming, transition,
    dueToday, overdue, next7,
    biosecurityToday,
    actions: actions.slice(0, 7),
    alerts,
    tips,
    practice,
    targets,
  };
}

/** Feed expected for one specific day (g/bird) — shared performance model. */
export function expectedFeedPerBirdOnDayG(breed, day) {
  return Math.round(expectedFeedPerBirdOnDay(breed, day) * 1000);
}

export { expectedFeedPerBird };
