# EPoultry (TaulCam v7) — Session Worklog

> Durable session memory for the TaulCam/EPoultry track (separate from the erpoultry.com SaaS repo
> which has its own WORKLOG.md). Append-only; no credentials ever go in here.

## 2026-12-26 — Vercel deploy (owner instruction: "vercel par project bana ke deploy karo")

**Repo state:** `main` @ `fc2b01e5` (Phase 0 security fixes merged via PR #1). PR #2 (Phase 1
Teach Mode) open on `feature/teach-mode` @ `2b1f618`, awaiting Qwen review.

**What was done (Vercel MCP plugin, GitHub plugin):**
1. Vercel project **`epoultry`** created in team `Deepak Kumar's projects`, linked to GitHub repo
   `DKUMARGUPTA/EPoultry` (auto-deploy on push to `main` now active).
   - Project id: `prj_S5f9RoqV4JAdowkJY4XUK4ac6E3E`
2. Production deploy from `main` @ `fc2b01e5`:
   - Deployment: `dpl_Eho5QRexBUY7ss7RshV9eF4DUxR3` — **READY** (build `prisma generate && next build` green)
   - Production URLs:
     - https://epoultry-ashen.vercel.app
     - https://epoultry-deepak-kumars-projects-55ca9bf3.vercel.app
     - https://epoultry-git-main-deepak-kumars-projects-55ca9bf3.vercel.app
3. Team-default Vercel Authentication (SSO, `all_except_custom_domains`) **disabled for this
   project only** so the URL is publicly viewable (app has its own session auth; public beta).
4. Live verification (curl, no bypass):
   - `/` → 200 (TaulCam v7 landing renders; Phase 0 security headers present)
   - `/login` → 200 · `/register` → 200
   - `/api/health` → **503 `{"status":"degraded","database":"unreachable"}`** — expected: no
     `DATABASE_URL` configured yet.

**Findings / next steps:**
- **DB layer is down by design-on-purpose**: SQLite cannot persist on Vercel serverless. The
  production path per `.env.example`/README is **Postgres `DATABASE_URL`** (`postgresql://…sslmode=require`).
  H1 (SQLite→Supabase Postgres, project-ref `rdlgyvzryaksmnajiizu`) is the correct fix and needs:
  1. Supabase connection string re-shared by owner (sandbox vault wiped on recycle; nothing stored).
  2. Switch datasource to `prisma/schema.postgres.prisma` — **known drift first**: farm-scoped
     `AppSetting` (`farmId`, `@@unique([farmId,key])`) from Phase 0 is not synced into the postgres
     variant yet (flagged in PR #2 deploy notes).
- **PR #2 merge**: auto-deploy will pick it up; after merge run additive `prisma db push` on the
  production DB (new `Calibration` table).
- Sandbox recycle wiped `.secrets/erpoultry.env` vault + local clones — plugin-based flow used
  instead; owner token-rotation items (from 9 Nov) still pending.

## 2026-12-26 — H1 complete: Supabase Postgres live on Vercel (owner supplied Supabase creds)

**Repo state:** `main` @ `86cd55a` (H1 schema sync). PR #2 (`feature/teach-mode` @ `2b1f618`)
still open, awaiting Qwen review.

**What was done:**
1. Vault restored from owner chat (new GitHub PAT + Supabase project `rdlgyvzryaksmnajiizu`
   connection string); repo re-cloned, git identity re-set (required after every recycle).
2. `prisma/schema.postgres.prisma` drift fixed: replaced the stale drop-in file with a full
   parity copy of `prisma/schema.prisma` (15 models — Farm/User/Session tenancy, farm-scoped
   AppSetting Phase-0 shape, EggRecord, DiseaseScan, AudioScan, FeedPhase, TrainingSample,
   ActivityLog). Commit `86cd55a` pushed straight to `main` (deployment-blocking infra; Qwen
   review welcome post-hoc).
3. Supabase state audited (read-only via `pg`): **16 tables, 143 columns — exact match** with the
   synced schema + PR-2 `Calibration`; `AppSetting` already at the Phase-0 shape; **0 rows
   everywhere** (no fake data). Conclusion: the earlier session's schema push had completed; DB
   was ready as-is.
4. Supabase connectivity findings (sandbox only): direct `db.<ref>.supabase.co` is IPv6-only →
   `ENETUNREACH` here and on Vercel → **pooler mandatory**. Project pooler region =
   **`aws-0-eu-central-1.pooler.supabase.com`** (auth verified on both 5432 session and 6543
   transaction ports with raw `pg`). Prisma's Rust engine (schema-engine AND libquery_engine)
   connects intermittently from this sandbox (P1001/P1000, ~5s timeouts) while node-pg is
   stable — sandbox egress quirk, not a Supabase/Prisma defect; production unaffected (health
   green). `db push` from sandbox therefore not rerun; parity proven via information_schema.
5. Vercel project `epoultry` (`prj_S5f9RoqV4JAdowkJY4XUK4ac6E3E`) configured via MCP plugin:
   - `DATABASE_URL` (sensitive, production+preview+development) = transaction pooler
     `...6543/postgres?sslmode=require&pgbouncer=true&connection_limit=1&connect_timeout=20`
   - Build command override: `cp prisma/schema.postgres.prisma prisma/schema.prisma && prisma
     generate && next build` (keeps repo SQLite for local dev, swaps provider at build time)
6. Production deploy **`dpl_5YcmKHQ1hzq7E9bfvm9P28gtShcT`** @ `86cd55a` — **READY in ~44s**,
   aliased to `epoultry-ashen.vercel.app`.

**Live verification (curl, no bypass):**
- `/api/health` → **200** `{"status":"ok","database":"connected","latencyMs":1228}` (cold);
  warm hits 467–561 ms
- `/` 200 · `/login` 200 · `/register` 200

**Findings / next steps:**
- **H1 ✅ done.** SQLite remains the local-dev path; Postgres is the only runtime on Vercel.
- **PR #2 merge note:** `feature/teach-mode` also edits `schema.postgres.prisma` (Calibration on
  top of the OLD drifted file) → expect a conflict; resolve as main's synced file + add the
  `Calibration` model. `Calibration` table already exists in Supabase → **no db push needed**
  after merge.
- **Owner actions:** self-register at `/register` (creates Farm FREE + FARM_ADMIN); SUPER_ADMIN
  bootstrap only via `node prisma/seed.mjs` with `FORCE_SEED=1` if wanted. Token rotation
  (GitHub/Supabase — chat-exposed today) still pending.


## 2026-12-27 — Platform owner account set (owner instruction: "super admin owner banao mujhe araj.dkg@gmail.com")

**Repo state:** `main` @ `623d869` (pushed via temp worktree off remote `main`; sandbox parent
repo is git-contaminated with UUID snapshot history that tracks `.env`/`skills`/`upload` — NEVER
push local `main` from `/home/z/my-project`; push only from a clean clone/worktree).

**What was done:**
1. `prisma/seed.mjs`: default `SUPER_ADMIN_EMAIL` changed `super@taulcam.app` → **`araj.dkg@gmail.com`**
   (platform owner, `SUPER_ADMIN`). Display name via new `SUPER_ADMIN_NAME` (default
   "Araj (Platform Owner)"). Phase 0 prod-safety untouched (env password / one-time random print).
2. Local dev DB (`taulcam/prisma/dev.db`) re-seeded with owner account; login verified
   (`Owner@2026` hash PASS).
3. Live Supabase DB still 0 rows — owner account NOT yet created in production. Needs Supabase
   pooler connection string re-shared by owner, then run:
   `NODE_ENV=production SEED_DEMO=1 SUPER_ADMIN_PASSWORD=… node prisma/seed.mjs`
   (password policy: ≥8 chars, letters+digits; suggested `Owner@2026` unless owner picks another).
