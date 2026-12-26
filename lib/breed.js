// TaulCam v7 — experimental breed suggestion from plumage colour features
// (builtin-breed-v1). Clearly labelled as a suggestion — the farmer confirms.
// Client sends pixel-bucket ratios of a centered bird photo:
//   white, yellow, brown, black, orange (beak/legs tint), other

const CANDIDATES = [
  { key: 'Cobb430Y', label: 'Cobb 430Y (white broiler)', hint: 'fast-growing white feathered broiler' },
  { key: 'Ross308', label: 'Ross 308 (white broiler)', hint: 'fast-growing white feathered broiler' },
  { key: 'Desi', label: 'Desi / Local (coloured)', hint: 'slow-growing coloured village bird' },
  { key: 'Duck', label: 'Duck / Waterfowl', hint: 'broader bill, larger body' },
];

export function suggestBreed(f) {
  const { white = 0, yellow = 0, brown = 0, black = 0, orange = 0 } = f;
  const s = {
    Cobb430Y: 0.10 + white * 8 + orange * 1.4 + Math.max(0, 0.25 - brown) * 0.6,
    Ross308: 0.10 + white * 7.5 + Math.max(0, 0.35 - yellow) * 1.2 + Math.max(0, 0.25 - brown) * 0.5,
    Desi: 0.08 + brown * 7 + black * 5.5 + Math.max(0, 0.45 - white) * 1.5,
    Duck: 0.05 + white * 2.2 + orange * 4.2 + Math.max(0, 0.3 - brown) * 0.8,
  };
  const total = Object.values(s).reduce((a, b) => a + b, 0) || 1;
  const candidates = CANDIDATES.map((c) => ({
    breed: c.key,
    label: c.label,
    confidence: Math.round((s[c.key] / total) * 1000) / 10,
  })).sort((a, b) => b.confidence - a.confidence);

  return {
    suggestion: candidates[0].breed,
    label: candidates[0].label,
    confidence: candidates[0].confidence,
    candidates,
    disclaimer: 'Colour-based suggestion (experimental). Always confirm the breed manually — white broiler strains are not distinguishable by plumage alone.',
  };
}
