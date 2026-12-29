// TaulCam ERP — money is integer paise (BigInt) everywhere. No Float, no exceptions.
// (skills/_shared/conventions.md: "floats rot money"). UI display converts at the
// edge only — rupeesFromPaise / formatINR are for rendering, never for math.

// Accepts integer paise as BigInt or a safe integer Number; rejects anything else.
export function assertPaise(v, label = 'amount') {
  if (typeof v === 'bigint') return v;
  if (Number.isInteger(v)) return BigInt(v); // safe integer passed by a test/fixture
  throw new TypeError(`${label}: expected integer paise (BigInt), got ${typeof v} ${String(v)}`);
}

// Rupees -> paise, HALF-UP on the 0.1-paise digit (away from zero for negatives).
// Accepts number or string ("1234.5", "1,234.50", "₹999"). Returns BigInt paise.
export function toPaise(rupees) {
  if (typeof rupees === 'bigint') return rupees; // already paise
  const s = String(rupees).trim().replace(/[,\s₹]/g, '');
  if (!/^-?\d+(\.\d+)?$/.test(s)) throw new TypeError(`toPaise: not a rupee amount: ${String(rupees)}`);
  const neg = s.startsWith('-');
  const [int, frac = ''] = (neg ? s.slice(1) : s).split('.');
  const f3 = ((frac || '') + '000').slice(0, 3); // 3rd decimal is tenths of a paise
  let paise = BigInt(int) * 100n + BigInt(f3.slice(0, 2) || '0');
  if (Number(f3[2] || '0') >= 5) paise += 1n;
  return neg ? -paise : paise;
}

// Display-only conversion. Rendering edge; never feed back into math.
export function rupeesFromPaise(paise) {
  return Number(assertPaise(paise)) / 100;
}

const inr = new Intl.NumberFormat('en-IN', { style: 'currency', currency: 'INR' });
export function formatINR(paise) {
  return inr.format(rupeesFromPaise(paise));
}

// Largest-remainder split: parts always sum EXACTLY to the total (the CGST/SGST
// gotcha — rounding each part independently lets them drift from the whole).
// weights: positive numbers (ratios only; scale is irrelevant). Negative totals
// are handled by splitting the magnitude and restoring the sign. Throws when a
// weight is not a positive finite number or when the total is not integer paise.
export function splitPaise(totalPaise, weights) {
  const total = assertPaise(totalPaise, 'splitPaise.total');
  if (!Array.isArray(weights) || weights.length === 0) throw new TypeError('splitPaise: weights array required');
  for (const w of weights) {
    if (!Number.isFinite(w) || w <= 0) throw new TypeError(`splitPaise: weights must be positive finite numbers, got ${String(w)}`);
  }
  const sign = total < 0n ? -1n : 1n;
  const magnitude = total < 0n ? -total : total;
  const W = weights.reduce((a, b) => a + b, 0);
  const den = BigInt(1000000); // fixed-point weights (µ) keep the remainder math integral
  const scaled = weights.map((w) => (magnitude * BigInt(Math.round((w / W) * 1000000))) / den);
  let distributed = scaled.reduce((a, b) => a + b, 0n);
  // largest remainder gets the leftover paise (ties broken by index order)
  let leftover = magnitude - distributed;
  const rem = weights.map((w, i) => {
    const exact = (magnitude * BigInt(Math.round((w / W) * 1000000))) % den;
    return { i, rem: exact };
  });
  rem.sort((a, b) => (b.rem > a.rem ? 1 : b.rem < a.rem ? -1 : a.i - b.i));
  const parts = scaled.map((p) => sign * p);
  for (let k = 0; k < Number(leftover); k++) parts[rem[k % rem.length].i] += sign;
  if (parts.reduce((a, b) => a + b, 0n) !== total) throw new Error('splitPaise: internal split invariant broken');
  return parts;
}
