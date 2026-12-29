#!/bin/bash
# Audit T12: one-command full test lane — fresh DB, build, prod server, all suites.
set -uo pipefail
cd "$(git rev-parse --show-toplevel 2>/dev/null || echo .)"
# Unconditional: this lane is DEFINED as "fresh local DB" (it runs db push
# --accept-data-loss). Honoring an inherited DATABASE_URL would silently wipe
# that database instead — and this sandbox leaks one into the shell env.
export DATABASE_URL="file:$(pwd)/prisma/dev.db"

echo "== [1/6] schema parity =="
bash scripts/check-schema-parity.sh || exit 1

echo "== [2/6] fresh db =="
# SUPER_ADMIN_PASSWORD gives the lane a known super-admin login (auth-flow lane 6
# tests the platform-owner self-reset escape hatch with it). Policy-compliant default.
export SUPER_ADMIN_PASSWORD="${SUPER_ADMIN_PASSWORD:-LocalLane123}"
npx prisma db push --skip-generate --accept-data-loss >/dev/null && node prisma/seed.mjs | tail -1

echo "== [3/6] unit + engine pins =="
node scripts/test-math.mjs || exit 1
node scripts/test-engine.mjs || exit 1
node scripts/test-auth-reset.mjs || exit 1   # password policy + reset-token hashing; SQLite integration runs locally (DATABASE_URL set), skips in CI
node scripts/test-inventory.mjs || exit 1   # Phase B: FIFO/FEFO + generators; SQLite integration runs locally, skips in CI
node scripts/test-ledger.mjs || exit 1     # Phase A: posting core; SQLite lane runs locally, skips in CI
node scripts/test-gst.mjs || exit 1        # bird-sale invoice math
node scripts/test-reorder.mjs || exit 1    # reorder engine
node scripts/test-accounting.mjs || exit 1 # Phase C+D: allocations, settlement, tax, close gate; SQLite lane runs locally

echo "== [4/6] build =="
npm run build || exit 1

echo "== [5/6] start prod server + health poll =="
# Orphan-server guard: a leftover `next-server` from a previous run would own
# :3000 and silently serve STALE in-memory rate-limit buckets to every suite
# (real incident 2026-12-28: EADDRINUSE was ignored, health poll passed against
# the old process, whole lane went 429/401). Also use `npx next start` directly
# so SERVER_PID is the actual server process — `npm run start` wraps it and
# killing npm leaves the child orphaned.
pkill -f 'next-server' 2>/dev/null || true
pkill -f 'next start' 2>/dev/null || true
sleep 1
npx next start >/tmp/ep-server.log 2>&1 &
SERVER_PID=$!
trap 'kill $SERVER_PID 2>/dev/null; pkill -f "next-server" 2>/dev/null || true' EXIT
for i in $(seq 1 60); do
  curl -sf http://localhost:3000/api/health >/dev/null 2>&1 && break
  sleep 1
  [ "$i" = 60 ] && { echo "server never became healthy"; tail -20 /tmp/ep-server.log; exit 1; }
done

echo "== [6/6] suites =="
# auth-flow runs FIRST — it registers a farm and does several logins, so it needs
# the untouched per-IP rate-limit buckets (register: 4/30min, login-ip: 32/5min).
bash scripts/test-auth-flow.sh || FAILED=1
bash scripts/functional-smoke.sh || FAILED=1
node scripts/test-practices.mjs || FAILED=1
node scripts/test-phase0-fixes.mjs 2>/dev/null || FAILED=1
bash scripts/security-smoke.sh || FAILED=1
bash scripts/test-saas.sh || FAILED=1

[ "${FAILED:-0}" = 0 ] && echo "FULL LANE GREEN" || { echo "FULL LANE RED"; exit 1; }
