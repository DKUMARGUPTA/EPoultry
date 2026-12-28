// Password primitives — ZERO framework imports (no next/headers, no Prisma).
// Deliberately split out of lib/auth.js so plain-node processes (tests, seeds,
// ops scripts) can import them: next/headers only resolves inside the Next.js
// bundler and crashes ERR_MODULE_NOT_FOUND in a bare `node` process.
import crypto from 'crypto';

// ---------- password hashing (scrypt) ----------
export function hashPassword(password) {
  const salt = crypto.randomBytes(16).toString('hex');
  const hash = crypto.scryptSync(String(password), salt, 64).toString('hex');
  return `s1:${salt}:${hash}`;
}

/** Register-grade password policy — single source of truth (register + team routes). */
export function validatePassword(pw) {
  const s = String(pw || '');
  return s.length >= 8 && /[A-Za-z]/.test(s) && /\d/.test(s);
}

export function verifyPassword(password, stored) {
  try {
    const [, salt, hash] = String(stored).split(':');
    const test = crypto.scryptSync(String(password), salt, 64).toString('hex');
    return crypto.timingSafeEqual(Buffer.from(hash, 'hex'), Buffer.from(test, 'hex'));
  } catch {
    return false;
  }
}

// ---------- password reset tokens (hashing only; issuance/consumption in
// lib/password-reset.js which owns the DB access) ----------
export const RESET_TOKEN_MINUTES = 30;

/** SHA-256 of a reset token. The raw token is never stored — only this hash. */
export function hashResetToken(raw) {
  return crypto.createHash('sha256').update(String(raw)).digest('hex');
}
