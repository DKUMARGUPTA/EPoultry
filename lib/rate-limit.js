// ---------------------------------------------------------------------------
// TaulCam — in-memory sliding-window rate limiter.
//
// Protects authentication (brute force) and AI scan endpoints (abuse) without
// external infrastructure. For a single Node process this is exact; behind a
// multi-instance deployment swap the Map for Redis — the call signature stays.
// ---------------------------------------------------------------------------

const buckets = new Map(); // key -> array of timestamps (ms)

function prune(now, windowMs) {
  return (arr) => arr.filter((t) => now - t < windowMs);
}

/**
 * Consume one hit. Returns { allowed, remaining, retryAfterSec }.
 * @param {string} key    unique bucket key, e.g. `login:ip:1.2.3.4`
 * @param {number} limit  max hits per window
 * @param {number} windowMs window length in ms
 */
export function rateLimit(key, limit, windowMs = 60000) {
  const now = Date.now();
  const keep = prune(now, windowMs);
  const arr = keep(buckets.get(key) || []);
  if (arr.length >= limit) {
    const oldest = arr[0];
    return {
      allowed: false,
      remaining: 0,
      retryAfterSec: Math.max(1, Math.ceil((oldest + windowMs - now) / 1000)),
    };
  }
  arr.push(now);
  buckets.set(key, arr);
  // Opportunistic global cleanup so the Map never grows unbounded
  if (buckets.size > 5000) {
    for (const [k, v] of buckets) {
      if (!keep(v).length) buckets.delete(k);
    }
  }
  return { allowed: true, remaining: limit - arr.length, retryAfterSec: 0 };
}

/** Standard 429 response with Retry-After. */
export function tooManyRequests(rl, message) {
  return Response.json(
    { error: message || `Too many requests — try again in ${rl.retryAfterSec}s.` },
    { status: 429, headers: { 'Retry-After': String(rl.retryAfterSec) } }
  );
}

/**
 * Best-effort client IP from proxy headers.
 * Takes the LAST x-forwarded-for entry: the trusted edge proxy APPENDS the real
 * client IP, so a client-spoofed first entry can no longer rotate rate-limit
 * buckets (audit SEC-01). Falls back to x-real-ip, then 'unknown'.
 */
export function clientIp(req) {
  const h = req.headers;
  const xff = h.get('x-forwarded-for');
  if (xff) {
    const parts = xff.split(',').map((s) => s.trim()).filter(Boolean);
    if (parts.length) return parts[parts.length - 1];
  }
  return h.get('x-real-ip') || 'unknown';
}

// ---- named policies (single source of truth) -------------------------------
export const LIMITS = {
  login: { limit: 8, windowMs: 5 * 60000 },      // 8 tries / 5 min per IP+email
  register: { limit: 4, windowMs: 30 * 60000 },  // 4 farms / 30 min per IP
  scan: { limit: 30, windowMs: 60000 },          // 30 AI scans / min per farm
  calibrate: { limit: 12, windowMs: 60000 },     // 12 Teach Mode calibrations / min per farm
  password: { limit: 5, windowMs: 10 * 60000 },  // password ops / 10 min per user
};
