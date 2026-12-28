// TaulCam ERP — GST calculation. Owner decision (2026-12-28): bird sales first.
// Rates are DATA (TaxRate rows, schema.prisma) — this module never hardcodes tax
// law. The farm's CA confirms the rate before the first live invoice.
// Rounding: HALF-UP to whole paise, computed per line (invoice totals are sums of
// rounded lines, so what the buyer sees per line matches the total).

import { assertPaise } from './money.js';

export const BIRD_SALE = 'BIRD_SALE';

// One invoice line. qty is a positive integer (birds = NOS, or kg for weighed lots).
export function computeLineTax({ description = '', qty, unitPricePaise, ratePct, hsnCode = null, unit = 'NOS' }) {
  if (!Number.isInteger(qty) || qty <= 0) throw new TypeError(`qty must be a positive integer, got ${qty}`);
  const price = assertPaise(unitPricePaise, 'unitPricePaise');
  if (price < 0n) throw new TypeError('unitPricePaise cannot be negative');
  if (!Number.isFinite(ratePct) || ratePct < 0) throw new TypeError(`ratePct must be a finite non-negative percent, got ${ratePct}`);
  const lineTotalPaise = price * BigInt(qty);
  // tax = lineTotal * ratePct / 100, half-up. ratePct scaled by 100 (5% -> 500) to
  // keep the divisor integral; amounts are always positive here.
  const num = lineTotalPaise * BigInt(Math.round(ratePct * 100));
  const den = 10000n;
  let taxPaise = num / den;
  if ((num % den) * 2n >= den) taxPaise += 1n;
  return { description, hsnCode, qty, unit, unitPricePaise: price, ratePct, lineTotalPaise, taxPaise, grandPaise: lineTotalPaise + taxPaise };
}

// Bird-sale invoice (owner decision: birds only for now). items are uniform:
// [{description, qty, unitPricePaise}]. taxRatePct comes from the farm's TaxRate
// row for BIRD_SALE — pass it in, never look it up here (keeps this pure).
export function buildInvoice({ invoiceNo, date = new Date(), party, items, taxRatePct, hsnCode = null, unit = 'NOS', notes = null, placeOfSupply = null }) {
  if (!invoiceNo) throw new TypeError('buildInvoice: invoiceNo is required (nextInvoiceNo())');
  if (!party || !party.name) throw new TypeError('buildInvoice: party.name is required');
  if (!Array.isArray(items) || items.length === 0) throw new TypeError('buildInvoice: items array is empty');
  if (!Number.isFinite(taxRatePct) || taxRatePct < 0) throw new TypeError('buildInvoice: taxRatePct must come from a TaxRate row');
  const lines = items.map((it) =>
    computeLineTax({ description: it.description, qty: it.qty, unitPricePaise: it.unitPricePaise, ratePct: taxRatePct, hsnCode: it.hsnCode ?? hsnCode, unit: it.unit ?? unit })
  );
  const subtotalPaise = lines.reduce((a, l) => a + l.lineTotalPaise, 0n);
  const taxPaise = lines.reduce((a, l) => a + l.taxPaise, 0n);
  return {
    invoiceNo,
    date,
    party,
    placeOfSupply,
    lines,
    subtotalPaise,
    taxPaise,
    grandPaise: subtotalPaise + taxPaise,
    taxRatePct,
    notes,
  };
}

// Deterministic invoice number; the sequence counter lives in the DB (caller's
// idempotency duty — see skills/_shared/gotchas.md "unique constraints are the
// idempotency mechanism").
export function nextInvoiceNo(prefix, ym, seq) {
  const m = /^(\d{4})-(\d{2})$/.exec(ym || '');
  if (!m || Number(m[2]) < 1 || Number(m[2]) > 12) throw new TypeError(`nextInvoiceNo: ym must be a real YYYY-MM, got ${ym}`);
  if (!Number.isInteger(seq) || seq <= 0) throw new TypeError(`nextInvoiceNo: seq must be a positive integer, got ${seq}`);
  return `${prefix}-${m[1]}-${m[2]}-${String(seq).padStart(4, '0')}`;
}
