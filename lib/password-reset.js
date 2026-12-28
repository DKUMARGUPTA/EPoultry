// Password reset issuance + consumption — the ONLY writer of PasswordResetToken rows.
// Split from lib/auth.js (same reason as lib/password.js: plain-node importable,
// no next/headers). The raw token is returned exactly once and never stored.
import crypto from 'crypto';
import { db } from './db.js';
import { hashResetToken, RESET_TOKEN_MINUTES } from './password.js';

/** Issue a reset token for a user. Invalidates any previous outstanding token. */
export async function createPasswordReset(userId) {
  const raw = crypto.randomBytes(24).toString('base64url');
  await db.passwordResetToken.deleteMany({ where: { userId } }); // one active token per user
  await db.passwordResetToken.create({
    data: {
      userId,
      tokenHash: hashResetToken(raw),
      expiresAt: new Date(Date.now() + RESET_TOKEN_MINUTES * 60000),
    },
  });
  return raw;
}

/** Consume a raw reset token — returns the userId once, null on any failure. */
export async function consumePasswordReset(raw) {
  if (!raw || typeof raw !== 'string' || raw.length < 20 || raw.length > 200) return null;
  const row = await db.passwordResetToken.findUnique({ where: { tokenHash: hashResetToken(raw) } });
  if (!row || row.usedAt || row.expiresAt < new Date()) return null;
  await db.passwordResetToken.update({ where: { id: row.id }, data: { usedAt: new Date() } });
  return row.userId;
}
