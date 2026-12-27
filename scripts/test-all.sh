#!/bin/bash
# Audit T12: one-command full test lane — fresh DB, build, prod server, all suites.
set -uo pipefail
cd "$(git rev-parse --show-toplevel 2>/dev/null || echo .)"
export DATABASE_URL="${DATABASE_URL:-file:$(pwd)/prisma/dev.db}"

echo "== [1/6] schema parity =="
bash scripts/check-schema-parity.sh || exit 1

echo "== [2/6] fresh db =="
npx prisma db push --skip-generate --accept-data-loss >/dev/null && node prisma/seed.mjs | tail -1

echo "== [3/6] unit + engine pins =="
node scripts/test-math.mjs || exit 1
node scripts/test-engine.mjs || exit 1

echo "== [4/6] build =="
npm run build || exit 1

echo "== [5/6] start prod server + health poll =="
npm run start >/tmp/ep-server.log 2>&1 &
SERVER_PID=$!
trap 'kill $SERVER_PID 2>/dev/null' EXIT
for i in $(seq 1 60); do
  curl -sf http://localhost:3000/api/health >/dev/null 2>&1 && break
  sleep 1
  [ "$i" = 60 ] && { echo "server never became healthy"; tail -20 /tmp/ep-server.log; exit 1; }
done

echo "== [6/6] suites =="
bash scripts/functional-smoke.sh || FAILED=1
node scripts/test-practices.mjs || FAILED=1
node scripts/test-phase0-fixes.mjs 2>/dev/null || FAILED=1
bash scripts/security-smoke.sh || FAILED=1
bash scripts/test-saas.sh || FAILED=1

[ "${FAILED:-0}" = 0 ] && echo "FULL LANE GREEN" || { echo "FULL LANE RED"; exit 1; }
