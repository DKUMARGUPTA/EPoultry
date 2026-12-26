// ---------------------------------------------------------------------------
// TaulCam — flexible feed program engine.
// Every farm runs its batch differently: some use Pre-Starter for 10 days,
// some for 14, some skip it entirely. This engine records each flock's own
// program as day-windowed phases, then advises against common practice.
//
// All functions are pure and client-safe (used by both server pages and the
// program editor UI).
// ---------------------------------------------------------------------------

import { expectedFeedPerBird } from '@/lib/performance';
import { getExpectedWeight } from '@/lib/growth';

export const FEED_TYPES = ['Pre-Starter', 'Starter', 'Grower', 'Finisher'];

/** Approximate feed price bands (₹/kg) used for practice-cost notes. */
export const FEED_PRICE_EST = {
  'Pre-Starter': 40,
  'Starter': 35,
  'Grower': 33,
  'Finisher': 32,
};

/**
 * Named starting points. Farmers pick the closest one, then fine-tune days.
 * Day 1 = placement day. Last phase runs till sale (endDay null).
 */
export const FEED_PRESETS = [
  {
    id: 'standard-10ps',
    label: 'Standard — Pre-Starter till day 10',
    desc: 'Most common integrator program. Good balance of early gut development and cost.',
    phases: [
      { feedType: 'Pre-Starter', days: 10 },
      { feedType: 'Starter', days: 14 },
      { feedType: 'Grower', days: 11 },
      { feedType: 'Finisher', days: null },
    ],
  },
  {
    id: 'extended-14ps',
    label: 'Extended — Pre-Starter till day 14',
    desc: 'Stronger early nutrition for weak chicks or winter brooding. Costlier — change to starter gradually.',
    phases: [
      { feedType: 'Pre-Starter', days: 14 },
      { feedType: 'Starter', days: 13 },
      { feedType: 'Grower', days: 11 },
      { feedType: 'Finisher', days: null },
    ],
  },
  {
    id: 'early-7ps',
    label: 'Early switch — Pre-Starter till day 7',
    desc: 'For strong, uniform chicks. Saves pre-starter cost; watch week-1 growth closely.',
    phases: [
      { feedType: 'Pre-Starter', days: 7 },
      { feedType: 'Starter', days: 14 },
      { feedType: 'Grower', days: 12 },
      { feedType: 'Finisher', days: null },
    ],
  },
  {
    id: 'economy-3ph',
    label: 'Economy 3-phase — no separate Pre-Starter',
    desc: 'Starter crumble from day 1. Common where farms mix their own feed or budgets are tight.',
    phases: [
      { feedType: 'Starter', days: 21 },
      { feedType: 'Grower', days: 14 },
      { feedType: 'Finisher', days: null },
    ],
  },
];

/** Expand a preset into absolute day windows: [{feedType, startDay, endDay, name, note}] */
export function buildPhasesFromPreset(presetId) {
  const preset = FEED_PRESETS.find((p) => p.id === presetId) || FEED_PRESETS[0];
  let start = 1;
  const out = [];
  for (const ph of preset.phases) {
    const endDay = ph.days == null ? null : start + ph.days - 1;
    out.push({ feedType: ph.feedType, startDay: start, endDay, name: null, note: null });
    if (endDay != null) start = endDay + 1;
  }
  return out;
}

/** Convert editor rows ({feedType, days, name, note}) to absolute windows. */
export function phasesFromEditor(rows) {
  let start = 1;
  const out = [];
  for (const r of rows) {
    const days = Math.max(1, parseInt(r.days) || 0);
    const endDay = r.days == null || r.last ? null : start + days - 1;
    out.push({
      feedType: FEED_TYPES.includes(r.feedType) ? r.feedType : 'Starter',
      startDay: start,
      endDay,
      name: r.name?.trim() || null,
      note: r.note?.trim() || null,
    });
    if (endDay != null) start = endDay + 1;
  }
  return out;
}

/** Validate absolute windows. Returns error string or null. */
export function validatePhases(phases) {
  if (!phases?.length) return 'At least one feed phase is required';
  const sorted = [...phases].sort((a, b) => a.startDay - b.startDay);
  if (sorted[0].startDay !== 1) return 'First phase must start on day 1';
  for (let i = 0; i < sorted.length; i++) {
    const ph = sorted[i];
    if (!ph.feedType) return 'Every phase needs a feed type';
    if (ph.endDay != null && ph.endDay < ph.startDay) return `Phase ${i + 1} ends before it starts`;
    if (i > 0 && ph.startDay !== (sorted[i - 1].endDay ?? Infinity) + 1) {
      return 'Phases must be continuous — no gaps or overlaps (edit the number of days per phase)';
    }
  }
  const last = sorted[sorted.length - 1];
  if (last.endDay != null && last.feedType === 'Finisher') {
    // allowed but unusual — finisher normally runs till sale
  }
  return null;
}

/** Phase active on a given day (returns { phase, index }). */
export function phaseForDay(phases, day) {
  const sorted = [...(phases || [])].sort((a, b) => a.startDay - b.startDay);
  for (let i = 0; i < sorted.length; i++) {
    const ph = sorted[i];
    const ends = ph.endDay ?? Number.MAX_SAFE_INTEGER;
    if (day >= ph.startDay && day <= ends) return { phase: ph, index: i };
  }
  return { phase: sorted[sorted.length - 1] || null, index: sorted.length - 1 };
}

export function nextPhase(phases, day) {
  const sorted = [...(phases || [])].sort((a, b) => a.startDay - b.startDay);
  return sorted.find((ph) => ph.startDay > day) || null;
}

export function daysLeftInPhase(phase, day) {
  if (!phase) return null;
  if (phase.endDay == null) return null; // till sale
  return Math.max(0, phase.endDay - day + 1);
}

/** Expected feed per bird (kg) across a phase window. */
export function expectedPhaseIntakePerBird(breed, phase) {
  const to = phase.endDay ?? 50;
  return expectedFeedPerBird(breed, phase.startDay, to);
}

/**
 * Gradual changeover plan (standard practice: never switch feed abruptly —
 * mix old and new over ~3 days and avoid changeover on vaccination days).
 */
export function transitionPlan(fromPhase, toPhase) {
  return {
    title: `Feed change: ${fromPhase?.feedType} → ${toPhase?.feedType} on day ${toPhase?.startDay}`,
    steps: [
      { day: toPhase.startDay - 2, mix: '75% current + 25% new feed' },
      { day: toPhase.startDay - 1, mix: '50% + 50%' },
      { day: toPhase.startDay, mix: '25% current + 75% new' },
      { day: toPhase.startDay + 1, mix: '100% new feed' },
    ],
    notes: [
      'Never change feed on the same day as a vaccination or heat-stress spell — birds go off feed.',
      'Keep crumble/pellet form similar across the change; a sudden texture switch drops intake for 1–2 days.',
      'Expect a small temporary intake dip — a >8% dip for 2+ days means slow down the mix ratio.',
    ],
  };
}

/**
 * Compare the farmer's own program with common practice — generates
 * advisory notes ("kuch farmer 10 din, kuch 14 din" awareness).
 */
export function practiceNotes(phases, breed) {
  const sorted = [...(phases || [])].sort((a, b) => a.startDay - b.startDay);
  const notes = [];
  const ps = sorted.find((p) => p.feedType === 'Pre-Starter');
  const starter = sorted.find((p) => p.feedType === 'Starter');
  const grower = sorted.find((p) => p.feedType === 'Grower');
  const finisher = sorted.find((p) => p.feedType === 'Finisher');

  if (ps && ps.endDay) {
    const len = ps.endDay;
    if (len >= 13) {
      const extraDays = len - 10;
      const extraKgPerBird = expectedFeedPerBird(breed, 11, len);
      const cost = Math.round(extraKgPerBird * (FEED_PRICE_EST['Pre-Starter'] - FEED_PRICE_EST['Starter']) * 1000);
      notes.push({
        kind: 'info',
        text: `Pre-Starter runs to day ${len} (${extraDays} days longer than the common day-10 switch). Better gut development and early growth, but about ₹${cost.toLocaleString('en-IN')} extra per 1,000 birds. Change to Starter very gradually (3-day mix) — day-${len + 1} birds reject sudden texture changes.`,
      });
    } else if (len <= 7) {
      notes.push({
        kind: 'info',
        text: `Short Pre-Starter (till day ${len}). Saves cost, but watch week-1 crop fill (95%+ check at 24 h and 48 h) and day-7 weight — weak chicks may need 2–3 more days on pre-starter.`,
      });
    } else {
      notes.push({ kind: 'ok', text: `Pre-Starter till day ${len} — this matches the most common practice (day 8–12 switch is normal).` });
    }
  } else if (!ps) {
    notes.push({
      kind: 'info',
      text: 'No separate Pre-Starter phase — chicks go straight onto Starter crumble. Ensure very fine crumble quality and top-dress feed 4–6×/day in week 1; gut development depends on early intake.',
    });
  }

  if (starter && grower && grower.startDay < 21) {
    notes.push({ kind: 'warn', text: `Grower starts day ${grower.startDay} — before day 21. Protein drops at this age can slow frame development; consider extending Starter if day-21 weight is below the breed target.` });
  }
  if (finisher && finisher.startDay < 28) {
    notes.push({ kind: 'warn', text: `Finisher starts day ${finisher.startDay} — early. Finisher is lower in protein; watch growth rate and FCR over the following week.` });
  }
  if (finisher?.endDay != null) {
    notes.push({ kind: 'info', text: `Finisher window ends day ${finisher.endDay}. Usually Finisher continues till sale — if you plan a withdrawal feed (no-antibiotic period), record it as a separate phase.` });
  }
  if (!notes.length) {
    notes.push({ kind: 'ok', text: 'Program looks close to standard practice — the advisor will keep tracking phase-wise intake against the plan.' });
  }
  return notes;
}

/** Compact per-phase planning rows for UI tables. */
export function phaseRows(phases, breed) {
  const sorted = [...(phases || [])].sort((a, b) => a.startDay - b.startDay);
  return sorted.map((ph, i) => ({
    id: ph.id ?? `ph${i}`,
    feedType: ph.feedType,
    name: ph.name,
    note: ph.note,
    startDay: ph.startDay,
    endDay: ph.endDay,
    daysLabel: ph.endDay == null ? `Day ${ph.startDay} – sale` : `Day ${ph.startDay} – ${ph.endDay}`,
    expectedPerBird: Math.round(expectedPhaseIntakePerBird(breed, ph) * 1000), // grams
    expectedKgPerBird: Math.round(expectedPhaseIntakePerBird(breed, ph) * 100) / 100,
    price: FEED_PRICE_EST[ph.feedType] || 34,
  }));
}

/** Expected weight at the end of the current phase (planning helper). */
export function phaseEndWeight(breed, phase) {
  const to = phase?.endDay ?? null;
  if (to == null) return null;
  return getExpectedWeight(breed, to).mixed;
}
