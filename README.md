# EPoultry (TaulCam) — AI-Powered Poultry Farm Management Platform

World-class poultry flock management: AI weight analysis from photos, fecal disease screening, audio health scans, running-batch playbook, weather advisories, FCR & cost analytics, vaccination programs, egg records, PDF reports — on a multi-tenant SaaS foundation.

## Stack

- **Next.js 15 (App Router)** + React 18 — server components, route handlers
- **Prisma 6 + SQLite** (dev) — Postgres schema included (`prisma/schema.postgres.prisma`)
- Zero external auth libraries: scrypt password hashing + opaque session tokens in HttpOnly cookies
- In-memory sliding-window rate limiting (`lib/rate-limit.js`) — swap the Map for Redis in multi-instance deploys

## Quick start

```bash
npm install
npm run setup      # prisma generate + db push + demo seed
npm run dev        # http://localhost:3000
```

### Demo accounts (seeded)

| Role | Email | Password |
| --- | --- | --- |
| Super Admin | super@taulcam.app | super123 |
| Farm Admin | farmer@taulcam.app | demo123 |
| Farmer (worker) | worker@taulcam.app | worker123 |

> **Demo credentials are for local evaluation only.** Reset them before any real deployment, and change the password policy defaults if your compliance regime requires more than 8 chars + letters + digits.

## Security model (enterprise)

| Layer | Control |
| --- | --- |
| Passwords | scrypt (N=16384 default), 16-byte random salt, timing-safe compare, `s1:` versioned format |
| Sessions | 32-byte opaque tokens, HttpOnly + SameSite=Lax cookies, 30-day expiry, expired-session cleanup on login |
| Tenancy | Every flock/shed/entry/vaccine/egg/analysis read & write passes a farm-ownership guard (`lib/auth.js`: `requireFlock` / `requireShed` / `requireEgg` / `canAccessFarm`); foreign IDs return an opaque 404 (no existence leak) |
| Authorization | 3-tier roles: `FARMER` (day-2 operations) → `FARM_ADMIN` (team, plans, settings, deletes) → `SUPER_ADMIN` (platform console, all farms) |
| Rate limits | login 8/5min per IP+email (+ wider per-IP net), register 4/30min per IP, AI scans 30/min per farm |
| SSRF | External-engine tester blocks cloud-metadata/link-local targets and is admin-only |
| Headers | `X-Content-Type-Options`, `Referrer-Policy`, `Permissions-Policy` (camera/mic self for the scan modules), `X-Powered-By` disabled |
| Audit | `ActivityLog` records auth, CRUD, scans, plan changes with actor, farm and detail |
| Pages | Edge middleware gates app pages on session-cookie presence; every server component re-checks with `getSessionUser()` and redirects anonymous users to `/login` |

## Farmer-practice flexibility

- **Feed programs are per-flock** (`FeedPhase`): presets (standard 10-day or 14-day Pre-Starter) or a fully custom editor; the running-batch playbook reads the flock's own phases and warns before changeovers.
- **Vaccination modes**: `TEMPLATE` (standard/minimal program), `CUSTOM` (own schedule), or `NONE` (biosecurity-only — the playbook rotates daily biosecurity tasks and raises ND/IBD watch alerts instead).
- **Running Batch Playbook** (`lib/advisor.js`): today's targets (expected weight, feed/water/temp), deviation alerts (feed intake, mortality acceleration, water:feed ratio, house temperature), practice-comparison notes, and prioritized actions.

## Weather advisories (`lib/weather.js`)

Open-Meteo current + 7-day forecast per flock location → age-aware THI heat-stress bands (Tao & Xin 2003), brooding temperature checks, humid-heat vs dry-heat cooling strategy, monsoon protocol (litter, mycotoxins, water sanitisation), cold-wave protocol, wind/storm handling, layer-specific protections. Advisories respect flock age, bird type and vaccination mode.

## AI engine contract

- `POST /api/analyze` — weight analysis (built-in heuristic fallback + external YOLO/FastAPI/Roboflow)
- `POST /api/analyze-fecal` — 4-class fecal screening (Healthy/Coccidiosis/Salmonella/Newcastle)
- `POST /api/analyze-audio` — respiratory-stress audio scan
- `POST /api/analyze-breed` — breed auto-detect
- `GET /api/health` — liveness/readiness probe (DB check, version)

Configure the external engine in Settings (admin) — endpoint, provider, timeout; the built-in engines always remain as graceful fallback.

## Deployment notes

- **DATABASE_URL must be absolute for local SQLite.** The Prisma CLI and the client library resolve relative `file:` URLs against different directories, which silently splits your data across two files. Copy `.env.example`.
- The app builds with `output: 'standalone'` (see `next.config.js`): `next build` emits `.next/standalone/` with a traced, minimal `node_modules` — this is what cloud/container deploys should run (`node server.js`, with `.next/static` and `public/` copied alongside).
- Prisma generator targets `["native", "debian-openssl-3.0.x"]` — the Debian engine ships inside `node_modules/.prisma/client` for Debian 12-style runtimes.
- Dev DB lives at `prisma/dev.db` (gitignored). For production switch `datasource db` to Postgres (schema included) and set the connection string via env.
- The rate limiter is per-process; run a single app instance or back it with Redis when scaling horizontally.
- Back up `prisma/dev.db` (or your Postgres volume) on a schedule; the audit log makes exports reconcilable.
- Live demo: the SQLite database boots from `prisma/seed-data/` on first start; `$DATA_DIR` contents are per-instance and temporary on ephemeral hosts.
