import { db } from '@/lib/db';
import { requireUser } from '@/lib/auth';
import { featureEnabled } from '@/lib/plans';
import { toPaise } from '@/lib/money';
import { postEntry, LedgerError } from '@/lib/ledger/postEntry';
import { assertYearMonth } from '@/lib/accounting/period';

export const dynamic = 'force-dynamic';

// POST: a manual voucher — the owner-classified journal entry (skills/accounting:
// "a manual voucher is a JournalEntry … created through the ledger's postEntry
// path"; skills/accounts: "Do not let the UI pick accounts by free-text —
// dropdowns over the farm's COA rows only"). The farm's COA here is the stable
// 4-digit code set from the accounts skill — the code must exist in that set.
const COA_CODES = [
  '1010', '1020', '1100', '1110', '1120', '1130', '1200',
  '2010', '2020', '2100', '2200',
  '3010',
  '4010', '4020', '4030', '4900',
  '5010', '5020', '5030', '5040', '5050', '5060', '5070', '5900',
];

export async function POST(req) {
  const { user, res } = await requireUser(req, 'FARM_ADMIN');
  if (res) return res;
  if (!user.farmId) return Response.json({ error: 'Your account has no farm context — vouchers belong to a farm' }, { status: 400 });
  if (!featureEnabled(user.plan, 'accountingModule')) {
    return Response.json({ error: 'The Accounting module is a Pro feature — upgrade to enable it.', upgradeRequired: true }, { status: 402 });
  }

  const body = await req.json().catch(() => null);
  if (!body) return Response.json({ error: 'Invalid JSON body' }, { status: 400 });

  const memo = String(body.memo || '').trim();
  if (!memo) return Response.json({ error: 'A voucher needs a memo saying what happened' }, { status: 400 });

  const date = body.date ? new Date(body.date) : new Date();
  if (isNaN(date.getTime())) return Response.json({ error: 'Invalid voucher date' }, { status: 400 });
  // Months are written as YYYY-MM in checks elsewhere; keep the input honest here.
  assertYearMonth(`${date.getUTCFullYear()}-${String(date.getUTCMonth() + 1).padStart(2, '0')}`);

  const rawLines = Array.isArray(body.lines) ? body.lines : [];
  if (rawLines.length < 2) return Response.json({ error: 'A voucher needs at least 2 legs (debit and credit)' }, { status: 400 });

  let amountTotal = 0n;
  const lines = rawLines.map((l) => {
    const accountCode = String(l?.accountCode || '').trim();
    if (!COA_CODES.includes(accountCode)) {
      throw new LedgerError(`account code ${accountCode || '(empty)'} is not in the farm chart of accounts — pick from the dropdown`, 'LEDGER_ACCOUNT');
    }
    let debitPaise = 0n;
    let creditPaise = 0n;
    if (l?.debit != null && l?.debit !== '') {
      debitPaise = toPaise(l.debit);
    }
    if (l?.credit != null && l?.credit !== '') {
      creditPaise = toPaise(l.credit);
    }
    if (l?.debitPaise != null) debitPaise = typeof l.debitPaise === 'bigint' ? l.debitPaise : BigInt(Math.round(Number(l.debitPaise)));
    if (l?.creditPaise != null) creditPaise = typeof l.creditPaise === 'bigint' ? l.creditPaise : BigInt(Math.round(Number(l.creditPaise)));
    amountTotal += debitPaise > 0n ? debitPaise : creditPaise;
    return { accountCode, debitPaise, creditPaise, memo: String(l?.memo || '').trim().slice(0, 160) || null };
  });
  if (amountTotal <= 0n) return Response.json({ error: 'A voucher cannot be worth ₹0' }, { status: 400 });

  try {
    const entry = await postEntry(db, {
      farmId: user.farmId,
      date,
      memo: memo.slice(0, 300),
      sourceType: 'VOUCHER',
      sourceId: null,
      userId: user.id,
      actor: user.name,
      lines,
    });
    return Response.json({ ok: true, entryId: entry.id }, { status: 201 });
  } catch (e) {
    if (e instanceof LedgerError) return Response.json({ error: e.message }, { status: 400 });
    throw e;
  }
}
