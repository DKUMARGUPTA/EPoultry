// TaulCam ERP — posting period gate (Phase C). A CLOSED PostingPeriod is a door
// that swings one way: nothing posts into a closed month (skills/_shared/gotchas).
// Pure helpers here (no ledger import — postEntry.js imports US, keeping the
// dependency direction one-way: core → gate, never gate → core).
// The DB check lives in lib/ledger/postEntry.js so EVERY posting path — manual,
// generator, settlement, invoice — goes through it.

export class PeriodError extends Error {
  constructor(message, code = 'PERIOD_CLOSED') {
    super(message);
    this.name = 'PeriodError';
    this.code = code;
  }
}

/** 'YYYY-MM' of a Date (UTC month — entries store UTC instants; consistency matters, not locale). */
export function yearMonthOf(date) {
  const d = new Date(date);
  if (isNaN(d.getTime())) throw new PeriodError(`yearMonthOf: invalid date ${date}`, 'PERIOD_BAD_DATE');
  return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}`;
}

/**
 * Pure gate: is `date` inside a CLOSED period for this farm?
 * rows: PostingPeriod rows (plain objects). Absence of a row = OPEN — the gate
 * only blocks when an explicit CLOSED row exists (additive behavior, zero
 * migration risk for existing farms).
 */
export function assertPeriodOpen(rows, date) {
  const ym = yearMonthOf(date);
  const closed = (rows || []).find((r) => r.yearMonth === ym && String(r.status).toUpperCase() === 'CLOSED');
  if (closed) {
    throw new PeriodError(
      `cannot post into ${ym} — that period is CLOSED (locked on ${closed.closedAt ? new Date(closed.closedAt).toISOString().slice(0, 10) : 'an earlier date'}). Ask the owner to reopen the period first.`,
      'PERIOD_CLOSED'
    );
  }
  return ym;
}

/** Valid 'YYYY-MM' shape; real month. */
export function assertYearMonth(ym) {
  const m = /^(\d{4})-(\d{2})$/.exec(String(ym || ''));
  if (!m || Number(m[2]) < 1 || Number(m[2]) > 12) {
    throw new PeriodError(`month must be a real YYYY-MM, got ${String(ym)}`, 'PERIOD_BAD_MONTH');
  }
  return ym;
}
