// TaulCam v7 — authentication & tenancy helpers (no external deps: node crypto)
import crypto from 'crypto';
import { cookies } from 'next/headers';
import { db } from '@/lib/db';

export const SESSION_COOKIE = 'taulcam_session';
const SESSION_DAYS = 30;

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

// ---------- sessions ----------
export async function createSession(userId) {
  const token = crypto.randomBytes(32).toString('hex');
  const expiresAt = new Date(Date.now() + SESSION_DAYS * 86400000);
  await db.session.create({ data: { id: token, userId, expiresAt } });
  return token;
}

export async function destroySession(token) {
  if (!token) return;
  await db.session.deleteMany({ where: { id: token } });
}

const SECURE_FLAG = process.env.NODE_ENV === 'production' ? '; Secure' : '';

export function sessionCookie(token) {
  return `${SESSION_COOKIE}=${token}; HttpOnly; Path=/; Max-Age=${SESSION_DAYS * 86400}; SameSite=Lax${SECURE_FLAG}`;
}

export function clearCookie() {
  return `${SESSION_COOKIE}=; HttpOnly; Path=/; Max-Age=0; SameSite=Lax${SECURE_FLAG}`;
}

function readCookie(req, name) {
  const raw = req.headers.get('cookie') || '';
  for (const part of raw.split(';')) {
    const [k, ...v] = part.trim().split('=');
    if (k === name) return decodeURIComponent(v.join('='));
  }
  return null;
}

/** Resolve the logged-in user (+ farm + plan) from an API Request. */
export async function getUserFromRequest(req) {
  const token = readCookie(req, SESSION_COOKIE);
  if (!token) return null;
  const session = await db.session.findUnique({
    where: { id: token },
    include: { user: { include: { farm: true } } },
  });
  if (!session || session.expiresAt < new Date() || !session.user.active) return null;
  return formatUser(session.user);
}

/** Resolve the logged-in user inside server components. */
export async function getSessionUser() {
  const store = await cookies();
  const token = store.get(SESSION_COOKIE)?.value;
  if (!token) return null;
  const session = await db.session.findUnique({
    where: { id: token },
    include: { user: { include: { farm: true } } },
  });
  if (!session || session.expiresAt < new Date() || !session.user.active) return null;
  return formatUser(session.user);
}

function formatUser(u) {
  return {
    id: u.id,
    name: u.name,
    email: u.email,
    role: u.role,
    phone: u.phone,
    farmId: u.farmId,
    farm: u.farm ? { id: u.farm.id, name: u.farm.name, plan: u.farm.plan, ownerName: u.farm.ownerName, city: u.farm.city } : null,
    plan: u.farm?.plan || (u.role === 'SUPER_ADMIN' ? 'ENTERPRISE' : 'FREE'),
  };
}

export const ROLE_RANK = { SUPER_ADMIN: 3, FARM_ADMIN: 2, FARMER: 1 };

export function hasRole(user, minRole) {
  return user && ROLE_RANK[user.role] >= ROLE_RANK[minRole];
}

/** Standard 401/403 JSON response helper — returns user, or a Response to return early. */
export async function requireUser(req, minRole = 'FARMER') {
  const user = await getUserFromRequest(req);
  if (!user) return { user: null, res: Response.json({ error: 'Please log in to continue' }, { status: 401 }) };
  if (!hasRole(user, minRole)) {
    return { user, res: Response.json({ error: `This action requires the ${minRole} role` }, { status: 403 }) };
  }
  return { user, res: null };
}

/**
 * Data scope for queries: farm-scoped for farm users, global only for super
 * admin. A user with no farm context (or no user at all) sees NOTHING —
 * never an unscoped {} (audit DB-01: detached user must not get global reads).
 */
export function scopeWhere(user) {
  if (user && user.role === 'SUPER_ADMIN') return {};
  if (!user?.farmId) return { id: -1 };
  return { farmId: user.farmId };
}

/**
 * Tenancy guard: can this user touch a record that belongs to `farmId`?
 * Super admins (global operators) may access any farm; everyone else only
 * records of their own farm. Records with a null farmId (legacy/demo rows)
 * are treated as farm-less and only super admins may mutate them.
 */
export function canAccessFarm(user, farmId) {
  if (!user) return false;
  if (user.role === 'SUPER_ADMIN') return true;
  if (user.farmId == null) return false;
  return farmId === user.farmId;
}

/** Uniform opaque 404 — never reveal that a foreign ID exists. */
export function notFoundRes(entity = 'Record') {
  return Response.json({ error: `${entity} not found` }, { status: 404 });
}

/**
 * Load a flock and enforce tenancy in one step.
 * Returns { flock, res } — res is set on failure (404, opaque).
 */
export async function requireFlock(user, flockId, include = undefined) {
  if (!flockId || Number.isNaN(Number(flockId))) return { flock: null, res: notFoundRes('Flock') };
  const flock = await db.flock.findUnique({ where: { id: Number(flockId) }, include });
  if (!flock) return { flock: null, res: notFoundRes('Flock') };
  if (!canAccessFarm(user, flock.farmId)) return { flock: null, res: notFoundRes('Flock') };
  return { flock, res: null };
}

/** Same guard for a shed. */
export async function requireShed(user, shedId) {
  if (!shedId || Number.isNaN(Number(shedId))) return { shed: null, res: notFoundRes('Shed') };
  const shed = await db.shed.findUnique({ where: { id: Number(shedId) } });
  if (!shed) return { shed: null, res: notFoundRes('Shed') };
  if (!canAccessFarm(user, shed.farmId)) return { shed: null, res: notFoundRes('Shed') };
  return { shed, res: null };
}

/** Same guard for an egg record. */
export async function requireEgg(user, eggId) {
  if (!eggId || Number.isNaN(Number(eggId))) return { egg: null, res: notFoundRes('Record') };
  const egg = await db.eggRecord.findUnique({ where: { id: Number(eggId) } });
  if (!egg) return { egg: null, res: notFoundRes('Record') };
  if (!canAccessFarm(user, egg.farmId)) return { egg: null, res: notFoundRes('Record') };
  return { egg, res: null };
}
