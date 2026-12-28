// GST calculation tests (run: node scripts/test-gst.mjs) — pure, CI-safe.
// Owner decision 2026-12-28: bird sales first. Rates are DATA (TaxRate rows);
// these tests pin the MATH, not the law.
import { computeLineTax, buildInvoice, nextInvoiceNo, BIRD_SALE } from '../lib/gst.js';

let fail = 0;
const ok = (cond, name) => { if (!cond) { console.error('FAIL:', name); fail++; } else console.log('ok:', name); };
const throws = (fn, name) => {
  try { fn(); console.error('FAIL:', name, '(did not throw)'); fail++; }
  catch { console.log('ok:', name); }
};
const B = (n) => BigInt(n);

/* ---------- computeLineTax ---------- */
// 5% on ₹10,000.00 -> ₹500.00 exactly
const l1 = computeLineTax({ description: 'broiler males', qty: 100, unitPricePaise: B(100000), ratePct: 5 });
ok(l1.lineTotalPaise === B(10000000), 'computeLineTax: line total = qty × unit price');
ok(l1.taxPaise === B(500000) && l1.grandPaise === B(10500000), 'computeLineTax: 5% exact, no rounding drift');

// half-up rounding: 5% on 9999 paise = 499.95 -> 500
const l2 = computeLineTax({ qty: 1, unitPricePaise: B(9999), ratePct: 5 });
ok(l2.taxPaise === B(500), 'computeLineTax: .5 paise rounds HALF-UP (9999 × 5% -> 500)');

// just below half: 5% on 9997 paise = 499.85 -> 500? 499.85 rounds to 500 (>=.5). Use 4994: 249.70 -> 250? -> floor is 249.7 -> 250 yes.
// Use a cleaner case: 3% on 3333 paise = 99.99 -> 100
const l3 = computeLineTax({ qty: 1, unitPricePaise: B(3333), ratePct: 3 });
ok(l3.taxPaise === B(100), 'computeLineTax: 99.99 -> 100 half-up');

// 0% (exempt/live bird case often 0 — rate still comes from TaxRate data)
const l0 = computeLineTax({ qty: 42, unitPricePaise: B(15000), ratePct: 0 });
ok(l0.taxPaise === B(0) && l0.grandPaise === B(630000), 'computeLineTax: 0% rate -> zero tax');

throws(() => computeLineTax({ qty: 0, unitPricePaise: B(100), ratePct: 5 }), 'computeLineTax: qty must be positive int');
throws(() => computeLineTax({ qty: -3, unitPricePaise: B(100), ratePct: 5 }), 'computeLineTax: negative qty rejected');
throws(() => computeLineTax({ qty: 1, unitPricePaise: 10.5, ratePct: 5 }), 'computeLineTax: fractional paise rejected');
throws(() => computeLineTax({ qty: 1, unitPricePaise: B(100), ratePct: -1 }), 'computeLineTax: negative rate rejected');
throws(() => computeLineTax({ qty: 1, unitPricePaise: B(100), ratePct: NaN }), 'computeLineTax: NaN rate rejected');

/* ---------- buildInvoice (bird-sale shape) ---------- */
const inv = buildInvoice({
  invoiceNo: 'EP-1-2026-12-0001',
  party: { name: 'Sri Venkateswara Poultry Traders', gstin: '36ABCDE1234F1Z5' },
  taxRatePct: 5,
  hsnCode: '01059100', // live broilers — HSN recorded, owner/CA confirms
  items: [
    { description: 'Live broiler birds, 42 days', qty: 250, unitPricePaise: B(13500) },
    { description: 'Live broiler birds, culls', qty: 12, unitPricePaise: B(11000) },
  ],
});
ok(inv.subtotalPaise === B(250 * 13500 + 12 * 11000), 'buildInvoice: subtotal sums lines');
ok(inv.grandPaise === inv.subtotalPaise + inv.taxPaise, 'buildInvoice: grand = subtotal + tax');
ok(inv.lines.every((l) => l.hsnCode === '01059100'), 'buildInvoice: HSN propagated to lines');
ok(BIRD_SALE === 'BIRD_SALE', 'buildInvoice: BIRD_SALE code constant pinned');
throws(() => buildInvoice({ party: { name: 'x' }, items: [], taxRatePct: 5, invoiceNo: 'a' }), 'buildInvoice: empty items rejected');
throws(() => buildInvoice({ party: { name: 'x' }, items: [{ qty: 1, unitPricePaise: B(1) }], invoiceNo: 'a' }), 'buildInvoice: missing/NaN taxRatePct rejected');
throws(() => buildInvoice({ party: {}, items: [{ qty: 1, unitPricePaise: B(1) }], taxRatePct: 5, invoiceNo: 'a' }), 'buildInvoice: party.name required');

/* ---------- nextInvoiceNo ---------- */
ok(nextInvoiceNo('EP', '2026-12', 7) === 'EP-2026-12-0007', 'nextInvoiceNo: zero-padded sequence');
ok(nextInvoiceNo('EP', '2026-12', 1234) === 'EP-2026-12-1234', 'nextInvoiceNo: wide seq unpadded');
throws(() => nextInvoiceNo('EP', '2026-13', 1), 'nextInvoiceNo: bad month rejected');
throws(() => nextInvoiceNo('EP', '2026-12', 0), 'nextInvoiceNo: seq must be positive');

console.log(fail ? `\n${fail} FAILED` : '\nALL GST TESTS PASS');
process.exit(fail ? 1 : 0);
