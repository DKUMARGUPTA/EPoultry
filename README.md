[![CI](https://github.com/DKUMARGUPTA/EPoultry/actions/workflows/ci.yml/badge.svg)](https://github.com/DKUMARGUPTA/EPoultry/actions/workflows/ci.yml)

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

### Demo accounts (local dev / hosted demo only)

Seeding is environment-driven (audit C5 — no fixed credentials ship in the UI or seed for production):

| Variable | Meaning |
| --- | --- |
| `SEED_DEMO=1` | Seed the demo farm + demo accounts (`farmer@taulcam.app / demo123`, `worker@taulcam.app / worker123`) — local dev default is ON; production default is OFF |
| `SUPER_ADMIN_EMAIL` | Super admin login email (default `super@taulcam.app`) |
| `SUPER_ADMIN_PASSWORD` | Super admin password — in production, if unset, a strong random password is generated and printed ONCE to the server console |
| `NEXT_PUBLIC_SHOW_DEMO_CREDENTIALS=1` | Hosted-demo deployments may show non-privileged demo sign-ins on the login page; the platform console account is never shown |

`FORCE_SEED=1` allows an explicit production reset (super admin only, no demo accounts). Production seeds without one of these flags are refused.

## Security model (enterprise)

| Layer | Control |
| --- | --- |
| Passwords | scrypt (N=16384 default), 16-byte random salt, timing-safe compare, `s1:` versioned format |
| Sessions | 32-byte opaque tokens, HttpOnly + SameSite=Lax cookies, 30-day expiry, expired-session cleanup on login |
| Tenancy | Every flock/shed/entry/vaccine/egg/analysis read & write passes a farm-ownership guard (`lib/auth.js`: `requireFlock` / `requireShed` / `requireEgg` / `canAccessFarm`); foreign IDs return an opaque 404 (no existence leak) |
| Authorization | 3-tier roles: `FARMER` (day-2 operations) → `FARM_ADMIN` (team, plans, settings, deletes) → `SUPER_ADMIN` (platform console, all farms) |
| Rate limits | login 8/5min per IP+email (+ wider per-IP net), register 4/30min per IP, AI scans 30/min per farm, Teach Mode calibrations 12/min per farm |
| SSRF | AI endpoint values are validated at SAVE time (`lib/settings.js`: http(s) only, cloud-metadata/link-local blocked) and platform AI keys are `SUPER_ADMIN`-only; the connection tester shares the same policy and is admin-only |
| Settings | `AppSetting` rows are farm-scoped or platform-global (`farmId`); farm admins can only write farm keys (e.g. location), never AI endpoints |
| Headers | `X-Content-Type-Options`, `Referrer-Policy`, `Permissions-Policy` (camera/mic self for the scan modules), `X-Powered-By` disabled |
| Audit | `ActivityLog` records auth, CRUD, scans, plan changes with actor, farm and detail |
| Pages | Edge middleware gates app pages on session-cookie presence; every server component re-checks with `getSessionUser()` and redirects anonymous users to `/login` |

## Farmer-practice flexibility

- **Feed programs are per-flock** (`FeedPhase`): presets (standard 10-day or 14-day Pre-Starter) or a fully custom editor; the running-batch playbook reads the flock's own phases and warns before changeovers.
- **Vaccination modes**: `TEMPLATE` (standard/minimal program), `CUSTOM` (own schedule), or `NONE` (biosecurity-only — the playbook rotates daily biosecurity tasks and raises ND/IBD watch alerts instead).
- **Running Batch Playbook** (`lib/advisor.js`): today's targets (expected weight, feed/water/temp), deviation alerts (feed intake, mortality acceleration, water:feed ratio, house temperature), practice-comparison notes, and prioritized actions.

## Teach Mode — real weights without a trained model (Phase 1)

The built-in engine measures **relative** bird sizes from the photo; absolute kg requires a calibration.
Every flock starts in **demo mode**: bird counts and relative uniformity only — no invented kg numbers (audit C1).

1. Scan the flock photo (birds detected as areas),
2. weigh the same 3-5 birds on a scale and enter the weights in the **Teach Mode** card,
3. the app fits `W = k · areaPx^alpha` per flock (log-log least squares, R² quality score) and stores it (`Calibration`, one per flock).

At **R² ≥ 0.7** the flock switches to **calibrated mode** — real per-bird kg, average, range and a fit-quality chip.
Below 0.7 the calibration is stored but kg stays hidden. Re-calibrating replaces the fit (upsert).
Demo-mode scans are never recorded to the flock (no fake weight trends).

## Weather advisories (`lib/weather.js`)

Open-Meteo current + 7-day forecast per flock location → age-aware THI heat-stress bands (Tao & Xin 2003), brooding temperature checks, humid-heat vs dry-heat cooling strategy, monsoon protocol (litter, mycotoxins, water sanitisation), cold-wave protocol, wind/storm handling, layer-specific protections. Advisories respect flock age, bird type and vaccination mode.

## AI engine contract

- `POST /api/analyze` — weight analysis (demo / Teach Mode calibrated / external YOLO-FastAPI-Roboflow)
- `POST /api/calibrate` — Teach Mode per-flock calibration: `{ flockId, samples: [{areaPx, weightKg}] }` → `{ k, alpha, rSquared }`
- `POST /api/analyze-fecal` — 4-class fecal screening (Healthy/Coccidiosis/Salmonella/Newcastle)
- `POST /api/analyze-audio` — respiratory-stress audio scan
- `POST /api/analyze-breed` — breed auto-detect
- `GET /api/health` — liveness/readiness probe (DB check, version)

Configure the external engine in Settings (platform administrator only) — endpoint, provider, timeout; the built-in engines always remain as graceful fallback.

## Deployment notes

- **DATABASE_URL must be absolute for local SQLite.** The Prisma CLI and the client library resolve relative `file:` URLs against different directories, which silently splits your data across two files. Copy `.env.example`.
- The app builds with `output: 'standalone'` (see `next.config.js`): `next build` emits `.next/standalone/` with a traced, minimal `node_modules` — this is what cloud/container deploys should run (`node server.js`, with `.next/static` and `public/` copied alongside).
- Prisma generator targets `["native", "debian-openssl-3.0.x"]` — the Debian engine ships inside `node_modules/.prisma/client` for Debian 12-style runtimes.
- Dev DB lives at `prisma/dev.db` (gitignored). For production switch `datasource db` to Postgres (schema included) and set the connection string via env.
- The rate limiter is per-process; run a single app instance or back it with Redis when scaling horizontally.
- Back up `prisma/dev.db` (or your Postgres volume) on a schedule; the audit log makes exports reconcilable.
- Live demo: the SQLite database boots from `prisma/seed-data/` on first start; `$DATA_DIR` contents are per-instance and temporary on ephemeral hosts.
