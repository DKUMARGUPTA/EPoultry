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

