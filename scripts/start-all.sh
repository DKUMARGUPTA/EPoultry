#!/bin/bash
# EPoultry — start everything (web app + external YOLO engine).
# Usage: bash scripts/start-all.sh
#   Web app  -> http://localhost:3000
#   Engine   -> http://127.0.0.1:8001  (health: curl 127.0.0.1:8001/health)
# Then in the app: Settings -> AI Engine -> provider "Custom external endpoint",
# endpoint http://127.0.0.1:8001/analyze -> Save.
set -u
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
PY=/home/z/.venv/bin/python3

# 1. External YOLO engine (FastAPI + ultralytics)
if ! curl -s -m 2 http://127.0.0.1:8001/health > /dev/null 2>&1; then
  echo "[start] launching YOLO engine on :8001"
  (cd "$ROOT/engine-service" && nohup $PY -m uvicorn server:app --host 127.0.0.1 --port 8001 > /tmp/engine.log 2>&1 &)
else
  echo "[start] engine already up"
fi

# 2. Next.js web app on :3000
if ! curl -s -m 2 -o /dev/null http://localhost:3000/login; then
  echo "[start] launching web app on :3000"
  (cd "$ROOT" && nohup npm run dev > /tmp/next-dev.log 2>&1 &)
  sleep 5
else
  echo "[start] web app already up"
fi

echo "[start] done — app: http://localhost:3000 | engine health: http://127.0.0.1:8001/health"
