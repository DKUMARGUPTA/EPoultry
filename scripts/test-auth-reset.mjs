// Password reset flow tests (run: node scripts/test-auth-reset.mjs)
// Pure parts always run (CI-safe, DB-free): password policy + token hashing.
// SQLite integration runs only when DATABASE_URL is set (same pattern as
// scripts/test-ledger.mjs — CI has no DATABASE_URL and skips that lane).
import { validatePassword, hashResetToken, RESET_TOKEN_MINUTES } from '../lib/password.js';
import crypto from 'crypto';

let fail = 0;
const ok = (cond, name) => { if (!cond) { console.error('FAIL:', name); fail++; } else console.log('ok:', name); };

/* ---------- pure: password policy ---------- */
ok(validatePassword('farm1234') === true, 'validatePassword: 8+ chars with letters+digits accepted');
ok(validatePassword('Abcdefg1') === true, 'validatePassword: mixed case accepted');
ok(validatePassword('short1') === false, 'validatePassword: under 8 chars rejected');
ok(validatePassword('nodigitshere') === false, 'validatePassword: no digit rejected');
ok(validatePassword('12345678') === false, 'validatePassword: no letter rejected');
ok(validatePassword('') === false, 'validatePassword: empty rejected');
ok(validatePassword(null) === false, 'validatePassword: null rejected');
ok(validatePassword(12345678) === false, 'validatePassword: number-only (as string, no letter) rejected');

/* ---------- pure: token hashing ---------- */
const raw = crypto.randomBytes(24).toString('base64url');
const h1 = hashResetToken(raw);
const h2 = hashResetToken(raw);
ok(h1 === h2, 'hashResetToken: deterministic for the same token');
ok(h1 !== hashResetToken(raw + 'x'), 'hashResetToken: different token → different hash');
ok(/^[a-f0-9]{64}$/.test(h1), 'hashResetToken: 64-char lowercase hex (DB-unique friendly)');
ok(!h1.includes(raw.slice(0, 8)), 'hashResetToken: raw token not recoverable from hash');
ok(RESET_TOKEN_MINUTES === 30, 'RESET_TOKEN_MINUTES: 30-minute expiry pinned');

/* ---------- SQLite integration (skipped in CI) ---------- */
if (process.env.DATABASE_URL) {
  const { PrismaClient } = await import('@prisma/client');
  const { createPasswordReset, consumePasswordReset } = await import('../lib/password-reset.js');
  const db = new PrismaClient();
  try {
    const farm = await db.farm.create({ data: { name: `ResetQA ${Date.now()}`, ownerName: 'Reset QA' } });
    const user = await db.user.create({
      data: { farmId: farm.id, name: 'Reset QA', email: `reset-qa-${Date.now()}@test.local`, passwordHash: 's1:x:y', role: 'FARMER' },
    });

    const rawTok = await createPasswordReset(user.id);
    ok(typeof rawTok === 'string' && rawTok.length >= 20, 'integration: createPasswordReset returns a raw token');
    const rows = await db.passwordResetToken.findMany({ where: { userId: user.id } });
    ok(rows.length === 1, 'integration: exactly one outstanding token per user');
    ok(rows[0].tokenHash === hashResetToken(rawTok), 'integration: only the hash is stored, never the raw token');
    ok(!rows[0].tokenHash.includes(rawTok.slice(0, 10)), 'integration: raw token absent from stored hash');

    const got = await consumePasswordReset(rawTok);
    ok(got === user.id, 'integration: correct token consumes → returns userId');
    const again = await consumePasswordReset(rawTok);
    ok(again === null, 'integration: reuse of the same token rejected (single-use)');

    const raw2 = await createPasswordReset(user.id);
    const bad = await consumePasswordReset('AAAAAAAAAAAAAAAAAAAAAAAAAAAA');
    ok(bad === null, 'integration: unknown token rejected');
    ok(await consumePasswordReset(raw2 + 'tamper') === null, 'integration: tampered token rejected');
    await consumePasswordReset(raw2);

    // expiry path: craft an already-expired token directly
    const raw3 = 'expired-' + crypto.randomBytes(12).toString('hex');
    await db.passwordResetToken.create({
      data: { userId: user.id, tokenHash: hashResetToken(raw3), expiresAt: new Date(Date.now() - 60000) },
    });
    ok(await consumePasswordReset(raw3) === null, 'integration: expired token rejected');

    // re-issue invalidates the previous outstanding token
    const a = await createPasswordReset(user.id);
    const b = await createPasswordReset(user.id);
    const stale = await db.passwordResetToken.findFirst({ where: { userId: user.id, tokenHash: hashResetToken(a) } });
    ok(stale === null, 'integration: earlier token deleted on re-issue');
    ok((await consumePasswordReset(b)) === user.id, 'integration: newest token still works');

    // full password round-trip with scrypt hash
    const { hashPassword, verifyPassword } = await import('../lib/password.js');
    const newHash = hashPassword('newFarm123');
    await db.user.update({ where: { id: user.id }, data: { passwordHash: newHash } });
    const reloaded = await db.user.findUnique({ where: { id: user.id } });
    ok(verifyPassword('newFarm123', reloaded.passwordHash) === true, 'integration: new password verifies after reset-style update');
    ok(verifyPassword('s1:x:y', reloaded.passwordHash) === false, 'integration: old junk hash no longer verifies');

    // cascade: deleting the user removes tokens
    const orphan = await db.user.create({
      data: { farmId: farm.id, name: 'Cascade QA', email: `reset-qa2-${Date.now()}@test.local`, passwordHash: 's1:x:y', role: 'FARMER' },
    });
    await createPasswordReset(orphan.id);
    await db.user.delete({ where: { id: orphan.id } });
    ok((await db.passwordResetToken.findMany({ where: { userId: orphan.id } })).length === 0, 'integration: user delete cascades tokens');

    // housekeeping: Farm→User is an OPTIONAL relation → Prisma's default action is
    // SetNull (the user survives, detached); assert that, then clean up explicitly.
    await db.farm.delete({ where: { id: farm.id } });
    const detached = await db.user.findUnique({ where: { id: user.id } });
    ok(detached && detached.farmId === null, 'integration: farm delete detaches user (farmId → null)');
    await db.user.delete({ where: { id: user.id } });
    ok((await db.user.findUnique({ where: { id: user.id } })) === null, 'integration: QA rows cleaned up');
    console.log('SQLite integration lane complete');
  } finally {
    await db.$disconnect();
  }
} else {
  console.log('DATABASE_URL not set — skipping SQLite integration lane (CI-safe skip, same as test-ledger.mjs)');
}

if (fail) { console.error(`\n${fail} FAILURE(S)`); process.exit(1); }
console.log('\nALL PASSWORD-RESET TESTS PASS');
