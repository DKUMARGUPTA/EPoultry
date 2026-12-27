#!/bin/bash
# Audit T11: fail when prisma/schema.prisma and schema.postgres.prisma drift.
# Production (Vercel + Supabase) runs the postgres variant — silent drift = prod bugs.
set -euo pipefail
cd "$(git rev-parse --show-toplevel 2>/dev/null || echo .)"
strip() { grep -vE '^\s*(provider|url|datasource|generator|binaryTargets)' "$1" | grep -vE '^\s*//' | grep -v "^$" | grep -v '^\$'; }
if diff <(strip prisma/schema.prisma) <(strip prisma/schema.postgres.prisma) > /tmp/schema-drift.txt; then
  echo "SCHEMA PARITY OK"
else
  echo "SCHEMA DRIFT DETECTED:"; cat /tmp/schema-drift.txt
  exit 1
fi
