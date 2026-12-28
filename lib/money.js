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
