// ---------------------------------------------------------------------------
// Official growth anchor points (kg) — as used in TaulCam v5
// Source (per user's dataset): Cobb-Vantress Performance Objectives 2022 and
// Ross 308 Broiler Performance objectives.
//
// Values for days BETWEEN the official anchors (0, 21, 25, 28, 35, 42) are
// LINEAR INTERPOLATIONS and days beyond 42 are LINEAR EXTRAPOLATIONS.
// They are estimates, not official publishings. Day-0 weight (40 g) is a
// typical broiler hatch weight assumption.
// ---------------------------------------------------------------------------

export const BREEDS = {
  Cobb430Y: {
    id: 'Cobb430Y',
    name: 'Cobb 430 Y',
    anchors: {
      0:  { male: 0.04, female: 0.04, mixed: 0.04 },
      21: { male: 0.92, female: 0.78, mixed: 0.85 },
      25: { male: 1.35, female: 1.15, mixed: 1.25 },
      28: { male: 1.65, female: 1.42, mixed: 1.53 },
      35: { male: 2.35, female: 1.95, mixed: 2.15 },
      42: { male: 3.05, female: 2.45, mixed: 2.75 },
    },
  },
  Ross308: {
    id: 'Ross308',
    name: 'Ross 308',
    anchors: {
      0:  { male: 0.04, female: 0.04, mixed: 0.04 },
      21: { male: 0.88, female: 0.75, mixed: 0.82 },
      25: { male: 1.30, female: 1.10, mixed: 1.20 },
      28: { male: 1.60, female: 1.38, mixed: 1.49 },
      35: { male: 2.30, female: 1.90, mixed: 2.10 },
      42: { male: 2.95, female: 2.40, mixed: 2.68 },
    },
  },
};

export const SEXES = ['male', 'female', 'mixed'];

function interpolateAt(anchors, day, sex) {
  const days = Object.keys(anchors).map(Number).sort((a, b) => a - b);
  if (day <= days[0]) return anchors[days[0]][sex];
  const last = days[days.length - 1];
  if (day >= last) {
    // linear extrapolation using the final segment slope
    const prev = days[days.length - 2];
    const slope = (anchors[last][sex] - anchors[prev][sex]) / (last - prev);
    return anchors[last][sex] + slope * (day - last);
  }
  for (let i = 0; i < days.length - 1; i++) {
    const d0 = days[i], d1 = days[i + 1];
    if (day >= d0 && day <= d1) {
      const t = (day - d0) / (d1 - d0);
      return anchors[d0][sex] + t * (anchors[d1][sex] - anchors[d0][sex]);
    }
  }
  return anchors[last][sex];
}

/** Returns {male, female, mixed, estimated} for a given breed + day. */
export function getExpectedWeight(breedId, day) {
  const breed = BREEDS[breedId] || BREEDS.Cobb430Y;
  const anchorDays = Object.keys(breed.anchors).map(Number).sort((a, b) => a - b);
  const estimated = !(day === 0 || anchorDays.includes(day));
  const out = { estimated };
  for (const sex of SEXES) out[sex] = Math.round(interpolateAt(breed.anchors, day, sex) * 1000) / 1000;
  return out;
}

/** Full interpolated curve, one row per day from 0..maxDay. */
export function getGrowthCurve(breedId, maxDay = 56) {
  const rows = [];
  for (let d = 0; d <= maxDay; d++) rows.push({ day: d, ...getExpectedWeight(breedId, d) });
  return rows;
}

/** Compact table rows at the official anchor days (for the UI table). */
export function getAnchorTable(breedId) {
  const breed = BREEDS[breedId] || BREEDS.Cobb430Y;
  const days = Object.keys(breed.anchors).map(Number).sort((a, b) => a - b);
  return days.map((d) => ({ day: d, ...breed.anchors[d] }));
}

export function breedName(breedId) {
  return (BREEDS[breedId] || BREEDS.Cobb430Y).name;
}
