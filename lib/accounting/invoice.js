// TaulCam ERP Phase D — GST invoice assembly (bird sales first, owner decision
// 2026-12-28) and report classification (P&L / balance sheet).
//
// GST (skills/accounting + gotchas "GST rates are facts, not guesses"):
//   • The rate comes from a TaxRate ROW — resolved here from farm-scoped rows
//     first, then platform-default (farmId null) rows. If none is effective on
//     the invoice date, invoicing is BLOCKED with a clear message: the feature
//     stays off until the farm's CA enters the verified rate. No defaults.
//   • Tax stream (CGST_SGST vs IGST) is chosen EXPLICITLY by the farm at invoice
//     creation — place-of-supply law is a legal fact this repo does not guess.
//     CGST/SGST halves split with splitPaise so the parts sum exactly.
//   • Math comes from lib/gst.js (buildInvoice — half-up per line) untouched.
//
// Reports (skills/ledger): classification by COA code prefix (1000 assets,
// 2000 liabilities, 3000 equity, 4000 income, 5000 expenses — the stable Phase A
// numbering); everything is an aggregation over trial-balance rows, never a
// load-all-and-reduce over journal lines.

import { splitPaise } from '../money.js';

export class InvoiceError extends Error {
  constructor(message, code = 'INVOICE_INVALID') {
    super(message);
    this.name = 'InvoiceError';
    this.code = code;
  }
}

export const TAX_STREAMS = ['CGST_SGST', 'IGST'];

/**
 * Resolve the effective active TaxRate row for a code on a date: farm-scoped
 * rows win over platform defaults; effectiveFrom must be ≤ date. Returns null
 * when nothing applies — the caller BLOCKS invoicing then (never defaults).
 */
export function resolveTaxRate({ rates, code, farmId, date }) {
  const t = date.getTime();
  const applicable = (r) =>
    r.code === code && r.active && (r.farmId === farmId || (r.farmId == null && farmId == null) || (r.farmId == null && farmId != null)) &&
    new Date(r.effectiveFrom).getTime() <= t;
  // farm-scoped first, then platform default
  const farmRow = rates.find((r) => applicable(r) && r.farmId === farmId && farmId != null);
  const platformRow = rates.find((r) => applicable(r) && r.farmId == null);
  return farmRow || platformRow || null;
}

/**
 * Split an invoice's total tax into its stream components. CGST_SGST → two
 * equal halves (largest-remainder, exact); IGST → the whole in igstPaise.
 */
export function splitTax({ taxPaise, taxStream }) {
  const tax = typeof taxPaise === 'bigint' ? taxPaise : BigInt(Math.round(Number(taxPaise) || 0));
  if (tax < 0n) throw new InvoiceError('tax cannot be negative');
  if (!TAX_STREAMS.includes(taxStream)) throw new InvoiceError(`taxStream must be CGST_SGST or IGST (explicit choice, never inferred) — got ${taxStream}`);
  if (taxStream === 'IGST') return { cgstPaise: 0n, sgstPaise: 0n, igstPaise: tax };
  const [cgst, sgst] = splitPaise(tax, [1, 1]);
  return { cgstPaise: cgst, sgstPaise: sgst, igstPaise: 0n };
}

/**
 * The journal posting of a CASH bird sale (skills/accounts `sale` map):
 * debit Cash-in-hand 1010 (v1 cash sale — credit sales need a receivable
 * account, an owner decision not yet taken), credit Bird Sales 4020 + GST
 * Output 2100. Built as paise-exact lines for postEntry.
 */
export function buildSalePosting({ grandPaise, taxablePaise, taxPaise, memo = null }) {
  const grand = typeof grandPaise === 'bigint' ? grandPaise : BigInt(Math.round(Number(grandPaise) || 0));
  const taxable = typeof taxablePaise === 'bigint' ? taxablePaise : BigInt(Math.round(Number(taxablePaise) || 0));
  const tax = typeof taxPaise === 'bigint' ? taxPaise : BigInt(Math.round(Number(taxPaise) || 0));
  if (grand <= 0n) throw new InvoiceError('sale grand total must be greater than 0');
  if (taxable + tax !== grand) throw new InvoiceError(`sale totals do not compose: taxable ${taxable} + tax ${tax} ≠ grand ${grand}`);
  return [
    { accountCode: '1010', debitPaise: grand, creditPaise: 0n, memo: memo || 'bird sale (cash)' },
    { accountCode: '4020', debitPaise: 0n, creditPaise: taxable, memo: memo || 'bird sales' },
    ...(tax > 0n ? [{ accountCode: '2100', debitPaise: 0n, creditPaise: tax, memo: memo || 'GST output' }] : []),
  ];
}

// ---------------- report classification (COA prefix → statement line) ----------------

export function classifyAccountCode(code) {
  const c = String(code);
  if (/^1/.test(c)) return 'ASSET';
  if (/^2/.test(c)) return 'LIABILITY';
  if (/^3/.test(c)) return 'EQUITY';
  if (/^4/.test(c)) return 'INCOME';
  if (/^5/.test(c)) return 'EXPENSE';
  return 'UNKNOWN';
}

/**
 * P&L from trial-balance rows ({accountCode, debitPaise, creditPaise}):
 * net income = Σ income credits − Σ income debits + Σ expense debits − Σ expense
 * credits → expressed as netProfitPaise (>0 profit). Non-P&L codes are ignored.
 */
export function pnlFromTrialBalance(rows) {
  const P = (v) => (typeof v === 'bigint' ? v : BigInt(Math.round(Number(v) || 0)));
  const income = [], expense = [];
  let totalIncome = 0n;
  let totalExpense = 0n;
  for (const r of rows) {
    const kind = classifyAccountCode(r.accountCode);
    const debit = P(r.debitPaise ?? 0n);
    const credit = P(r.creditPaise ?? 0n);
    if (kind === 'INCOME') {
      const net = credit - debit;
      totalIncome += net;
      if (net !== 0n || debit !== 0n || credit !== 0n) income.push({ accountCode: r.accountCode, incomePaise: net });
    } else if (kind === 'EXPENSE') {
      const net = debit - credit;
      totalExpense += net;
      if (net !== 0n || debit !== 0n || credit !== 0n) expense.push({ accountCode: r.accountCode, expensePaise: net });
    }
  }
  return {
    income: income.sort((a, b) => (a.accountCode < b.accountCode ? -1 : 1)),
    expense: expense.sort((a, b) => (a.accountCode < b.accountCode ? -1 : 1)),
    totalIncomePaise: totalIncome,
    totalExpensePaise: totalExpense,
    netProfitPaise: totalIncome - totalExpense,
  };
}

/**
 * Balance sheet from TWO trial balances: asOf-date rows (position) and all-time
 * rows (so retained result can close the equation). Returns sections plus
 * `balanced` asserting A = L + E + retained result. Assets carry debit-positive
 * nets; liabilities/equity credit-positive nets.
 */
export function balanceSheetFromTrialBalance(rowsAsOf, rowsAllTime) {
  const P = (v) => (typeof v === 'bigint' ? v : BigInt(Math.round(Number(v) || 0)));
  const section = (rows, kind, col) => rows
    .filter((r) => classifyAccountCode(r.accountCode) === kind)
    .map((r) => ({
      accountCode: r.accountCode,
      balancePaise: (col === 'debit' ? P(r.debitPaise ?? 0n) - P(r.creditPaise ?? 0n) : P(r.creditPaise ?? 0n) - P(r.debitPaise ?? 0n)),
    }))
    .filter((r) => r.balancePaise !== 0n || true)
    .sort((a, b) => (a.accountCode < b.accountCode ? -1 : 1));
  const assets = section(rowsAsOf, 'ASSET', 'debit');
  const liabilities = section(rowsAsOf, 'LIABILITY', 'credit');
  const equity = section(rowsAsOf, 'EQUITY', 'credit');
  const pnlAll = pnlFromTrialBalance(rowsAllTime);
  const retainedResult = pnlAll.netProfitPaise; // credit-positive (profit adds to equity)
  const sumOf = (arr) => arr.reduce((a, r) => a + r.balancePaise, 0n);
  const totalAssets = sumOf(assets);
  const totalLiabilities = sumOf(liabilities);
  const totalEquity = sumOf(equity);
  return {
    assets, liabilities, equity,
    totalAssetsPaise: totalAssets,
    totalLiabilitiesPaise: totalLiabilities,
    totalEquityPaise: totalEquity,
    retainedResultPaise: retainedResult,
    balanced: totalAssets === totalLiabilities + totalEquity + retainedResult,
  };
}
