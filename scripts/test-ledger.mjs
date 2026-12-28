// ERP Phase A ledger tests (run: node scripts/test-ledger.mjs)
// Pure parts always run (CI-safe, DB-free). Integration with a real SQLite
// database runs only when DATABASE_URL is set — CI runs without it and skips.
import { validateLines, reversalLines, trialBalanceFromLines, postEntry, reverseEntry, trialBalance, LedgerError } from '../lib/ledger/postEntry.js';
import { toPaise } from '../lib/money.js';

let fail = 0;
const ok = (cond, name) => { if (!cond) { console.error('FAIL:', name); fail++; } else console.log('ok:', name); };
const throws = (fn, name, code) => {
  try { fn(); console.error('FAIL:', name, '(did not throw)'); fail++; }
  catch (e) {
    if (code && !(e instanceof LedgerError && e.code === code)) { console.error('FAIL:', name, `(wrong error: ${e.code || e.constructor.name}: ${e.message})`); fail++; }
    else console.log('ok:', name);
  }
};
// Async-aware: postEntry/reverseEntry reject via Promise, not sync throw.
// A sync-only helper would leak unhandled rejections and misreport (fixed 2026-12-28).
const throwsAsync = async (fn, name, code) => {
  try { await fn(); console.error('FAIL:', name, '(did not throw)'); fail++; }
  catch (e) {
    if (code && !(e instanceof LedgerError && e.code === code)) { console.error('FAIL:', name, `(wrong error: ${e.code || e.constructor.name}: ${e.message})`); fail++; }
    else console.log('ok:', name);
  }
};
const B = (n) => BigInt(n);

/* ---------- validateLines (pure) ---------- */
const balanced = [
  { accountCode: '1010', debitPaise: B(50000), creditPaise: 0n },
  { accountCode: '3010', debitPaise: 0n, creditPaise: B(50000) },
];
const t = validateLines(balanced);
ok(t.totalDebitPaise === B(50000) && t.totalCreditPaise === B(50000), 'validateLines: balanced entry returns equal totals');

throws(() => validateLines([balanced[0]]), 'validateLines: single leg rejected');
throws(() => validateLines([]), 'validateLines: empty rejected');
throws(() => validateLines([
  { accountCode: '1010', debitPaise: B(100), creditPaise: B(50) },
  { accountCode: '3010', debitPaise: 0n, creditPaise: B(50) },
]), 'validateLines: both sides on one leg rejected');
throws(() => validateLines([
  { accountCode: '1010', debitPaise: 0n, creditPaise: 0n },
  { accountCode: '3010', debitPaise: 0n, creditPaise: 0n },
]), 'validateLines: zero legs rejected');
throws(() => validateLines([
  { accountCode: '1010', debitPaise: B(50000), creditPaise: 0n },
  { accountCode: '3010', debitPaise: 0n, creditPaise: B(49999) },
]), 'validateLines: unbalanced entry rejected');
throws(() => validateLines([
  { accountCode: '1010', debitPaise: B(50000), creditPaise: 0n },
  { accountCode: '3010', debitPaise: 0n, creditPaise: B(50000) },
  { accountCode: '1020', debitPaise: B(-1), creditPaise: 0n },
]), 'validateLines: negative leg rejected');
throws(() => validateLines([
  { accountCode: '1010', debitPaise: 100.5, creditPaise: 0n },
  { accountCode: '3010', debitPaise: 0n, creditPaise: 100.5 },
]), 'validateLines: fractional paise rejected');
throws(() => validateLines([
  { accountCode: '', debitPaise: B(100), creditPaise: 0n },
  { accountCode: '3010', debitPaise: 0n, creditPaise: B(100) },
]), 'validateLines: missing accountCode rejected');

/* ---------- reversalLines (pure) ---------- */
const rev = reversalLines(balanced);
ok(rev[0].accountCode === '1010' && rev[0].debitPaise === 0n && rev[0].creditPaise === B(50000), 'reversalLines: sides swapped, codes kept');
ok(validateLines(rev).totalDebitPaise === B(50000), 'reversalLines: counter-entry is itself balanced');

/* ---------- trialBalanceFromLines (pure) ---------- */
const rows = [
  { accountCode: '3010', debitPaise: 0n, creditPaise: B(100000) },
  { accountCode: '1010', debitPaise: B(80000), creditPaise: 0n },
  { accountCode: '1100', debitPaise: B(20000), creditPaise: 0n },
  { accountCode: '1010', debitPaise: B(5000), creditPaise: 0n },
];
const tb = trialBalanceFromLines(rows);
ok(!tb.balanced && tb.totalDebitPaise === B(105000) && tb.totalCreditPaise === B(100000), 'trialBalanceFromLines: unbalanced input flagged (not coerced), sums still exact');
const acc1010 = tb.accounts.find((a) => a.accountCode === '1010');
ok(acc1010 && acc1010.balancePaise === B(85000), 'trialBalanceFromLines: per-account balance debit-positive');
ok(tb.accounts[0].accountCode === '1010', 'trialBalanceFromLines: accounts sorted by code');
const tb2 = trialBalanceFromLines([{ accountCode: '1010', debitPaise: B(100), creditPaise: 0n }, { accountCode: '3010', debitPaise: 0n, creditPaise: B(100) }]);
ok(tb2.balanced, 'trialBalanceFromLines: balanced fixture reports balanced');

/* ---------- money <-> ledger glue ---------- */
ok(validateLines([
  { accountCode: '1010', debitPaise: toPaise('1234.55'), creditPaise: 0n },
  { accountCode: '3010', debitPaise: 0n, creditPaise: toPaise(1234.55) },
]).totalDebitPaise === 123455n, 'money glue: toPaise feeds validateLines cleanly (no float rot)');

/* ---------- integration (optional, SQLite only) ---------- */
const url = process.env.DATABASE_URL || '';
if (url.startsWith('file:')) {
  const { execSync } = await import('child_process');
  const { PrismaClient } = await import('@prisma/client');
  execSync('npx prisma db push --skip-generate', { stdio: 'pipe' });
  const db = new PrismaClient({ datasources: { db: { url } } });
  const farm = await db.farm.create({ data: { name: `ledger-test-${Date.now()}` } });
  try {
    const entry = await postEntry(db, {
      farmId: farm.id, memo: 'feed purchase', sourceType: 'BILL', actor: 'tester',
      lines: [
        { accountCode: '1100', debitPaise: B(250000), creditPaise: 0n, memo: 'feed lot' },
        { accountCode: '2020', debitPaise: 0n, creditPaise: B(250000) },
      ],
    });
    ok(entry.id > 0 && entry.lines.length === 2 && entry.status === 'POSTED', 'postEntry: creates entry + lines');
    const log1 = await db.activityLog.findFirst({ where: { farmId: farm.id, action: 'ledger.post' } });
    ok(log1 != null, 'postEntry: audit row written in same tx');

    // Genuinely unbalanced (the earlier balanced fixture here was a test bug — it would
    // silently POST junk). Also prove rejection happened BEFORE the DB: no row created.
    const beforeCount = await db.journalEntry.count({ where: { farmId: farm.id } });
    await throwsAsync(() => postEntry(db, {
      farmId: farm.id, memo: 'bad', lines: [
        { accountCode: '1010', debitPaise: B(50000), creditPaise: 0n },
        { accountCode: '3010', debitPaise: 0n, creditPaise: B(49999) },
      ],
    }), 'postEntry: unbalanced rejected before DB', 'LEDGER_INVALID');
    ok(await db.journalEntry.count({ where: { farmId: farm.id } }) === beforeCount, 'postEntry: rejected entry wrote no rows');

    const rev2 = await reverseEntry(db, { entryId: entry.id, actor: 'tester' });
    ok(rev2.lines[0].debitPaise === B(0n) || rev2.lines.find((l) => l.accountCode === '2020').debitPaise === B(250000), 'reverseEntry: counter-entry legs swapped');
    const orig = await db.journalEntry.findUnique({ where: { id: entry.id } });
    ok(orig.status === 'REVERSED' && orig.reversedById === rev2.id, 'reverseEntry: original flipped REVERSED + linked');
    await throwsAsync(() => reverseEntry(db, { entryId: entry.id }), 'reverseEntry: double reversal rejected', 'LEDGER_STATE');

    const tbv = await trialBalance(db, farm.id);
    ok(tbv.balanced, 'trialBalance: farm view balanced (entry + reversal net)');
    const zero = await trialBalance(db, farm.id + 999999);
    ok(zero.accounts.length === 0 && zero.balanced, 'trialBalance: unknown farm = empty balanced view');

    await throwsAsync(() => reverseEntry(db, { entryId: 424242 }), 'reverseEntry: missing entry rejected', 'LEDGER_NOT_FOUND');
  } finally {
    await db.farm.delete({ where: { id: farm.id } }); // cascades journal rows
    await db.$disconnect();
  }
  console.log('ok: integration lane completed (SQLite)');
} else {
  console.log('ok: integration lane skipped (no DATABASE_URL) — pure lanes only');
}

console.log(fail ? `\n${fail} FAILED` : '\nALL LEDGER TESTS PASS');
process.exit(fail ? 1 : 0);
