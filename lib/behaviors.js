// EPoultry — broiler welfare behavior taxonomy (v1).
//
// Provenance: standardised 15-class broiler behavior vocabulary adopted from
// the ChickenVerse research benchmark methodology (Computers and Electronics
// in Agriculture, 2027 — CC BY-NC-SA 4.0). Only the factual class names and
// welfare interpretation are used here (facts are not copyrightable); no code,
// text, figures or dataset content from that repository is reproduced. The
// class set matches the ethogram used by commercial welfare-assessment
// protocols and is intended as the stable vocabulary for:
//   - future camera-based behavior modules (engine-service)
//   - audio/visual scan report labels
//   - welfare flag wording in lib/welfare.js
//
// Each class carries: label, grouping (positive / neutral / negative for
// broiler welfare), and a one-line field description for UI display.

export const BEHAVIORS = [
  { id: 'resting',           label: 'Resting',            group: 'neutral',  desc: 'Bird lying down, calm — normal when litter and temperature are comfortable.' },
  { id: 'feeding',           label: 'Feeding',            group: 'positive', desc: 'Active eating at feeders — a healthy flock shows strong, synchronized feeding peaks.' },
  { id: 'drinking',          label: 'Drinking',           group: 'positive', desc: 'Drinking at nipple lines — should roughly track feeding activity.' },
  { id: 'preening',          label: 'Preening',           group: 'positive', desc: 'Feather maintenance — indicates good feather condition and low stress.' },
  { id: 'walking',           label: 'Walking',            group: 'neutral',  desc: 'Moving between resources — gait quality matters (lameness watch).' },
  { id: 'standing',          label: 'Standing',           group: 'neutral',  desc: 'Stationary upright — high share may signal heat stress or litter problems.' },
  { id: 'stretching',        label: 'Stretching',         group: 'positive', desc: 'Wing/leg stretch — sign of comfort and sufficient space allowance.' },
  { id: 'litter_pecking',    label: 'Litter Pecking',     group: 'positive', desc: 'Exploratory pecking at litter — natural foraging behavior.' },
  { id: 'running',           label: 'Running',            group: 'neutral',  desc: 'Fast locomotion — bursts are normal; sustained running can indicate fright.' },
  { id: 'litter_scratching', label: 'Litter Scratching',  group: 'positive', desc: 'Scratching/foraging in litter — natural behavior, good litter condition indicator.' },
  { id: 'dust_bathing',      label: 'Dust Bathing',       group: 'positive', desc: 'Dust bathing in litter — strong positive welfare indicator (needs dry, friable litter).' },
  { id: 'head_scratching',   label: 'Head Scratching',    group: 'neutral',  desc: 'Scratching head with foot — occasional is normal; frequent may indicate external parasites.' },
  { id: 'body_shaking',      label: 'Body Shaking',       group: 'neutral',  desc: 'Ruffling/shaking feathers — normal after resting; watch for paired panting.' },
  { id: 'wing_flapping',     label: 'Wing Flapping',      group: 'negative', desc: 'Flapping beyond a short stretch — can signal heat stress, fright or overcrowding.' },
  { id: 'defecation',        label: 'Defecation',         group: 'neutral',  desc: 'Dropping voided — frequency and litter wetness feed the coccidiosis watch.' },
];

const BY_ID = Object.fromEntries(BEHAVIORS.map((b) => [b.id, b]));

export function isValidBehavior(id) {
  return Boolean(BY_ID[id]);
}

/**
 * Interpret a mix of observed behaviors (id -> share 0..1) into welfare hints.
 * Returns { negative, positive, alerts[], scoreAdjust } where scoreAdjust is a
 * small signed modifier (−6..+3) a caller MAY blend into a welfare score.
 */
export function interpretBehaviorMix(share = {}) {
  const alerts = [];
  let negative = 0, positive = 0, scoreAdjust = 0;
  for (const [id, v] of Object.entries(share)) {
    const b = BY_ID[id];
    if (!b) continue; // unknown ids are ignored, never trusted
    const share01 = Math.max(0, Math.min(1, Number(v) || 0));
    if (b.group === 'negative') {
      negative += share01;
      if (id === 'wing_flapping' && share01 >= 0.08) {
        alerts.push('Elevated wing flapping — check house temperature, stocking density and fright sources.');
      }
    } else if (b.group === 'positive') {
      positive += share01;
    }
  }
  if (negative >= 0.15) { scoreAdjust -= 6; alerts.push('High share of negative welfare behaviors observed in the last scan.'); }
  else if (negative >= 0.08) scoreAdjust -= 3;
  if (positive >= 0.55) { scoreAdjust += 3; }
  return { negative: Math.round(negative * 100) / 100, positive: Math.round(positive * 100) / 100, alerts, scoreAdjust };
}
