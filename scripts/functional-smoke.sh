#!/usr/bin/env bash
# EPoultry functional regression — farmer happy path end-to-end.
set -u
# --- anchor everything to the project root (node needs node_modules here) ---
cd "$(dirname "$0")/.." || exit 1
# Explicit absolute DATABASE_URL for node -e audit check (see security-smoke.sh)
export DATABASE_URL="${DATABASE_URL:-file:$PWD/prisma/dev.db}"  # audit: inherit runtime env so the suite checks the SAME db the app uses

BASE="http://localhost:3000"
XFF="X-Forwarded-For: 10.77.0.2"
PASS=0; FAIL=0
ok(){ PASS=$((PASS+1)); echo "  PASS  $1"; }
bad(){ FAIL=$((FAIL+1)); echo "  FAIL  $1"; }

# Login with retry — the security suite's brute-force test may have just filled
# the login rate-limit bucket (correct app behavior); wait out the window if so.
for i in 1 2 3 4 5 6; do
  code=$(curl -s -H "$XFF" -c /tmp/reg.jar -D /tmp/login-headers.txt -o /tmp/login-resp.json -w "%{http_code}" -X POST -H 'Content-Type: application/json' -d '{"email":"farmer@taulcam.app","password":"demo123"}' "$BASE/api/auth/login")
  [ "$code" = "200" ] && break
  wait=$(tr -d '\r' < /tmp/login-headers.txt | awk 'tolower($1)=="retry-after:"{print $2}')
  wait=${wait:-15}
  echo "  (login $code — waiting ${wait}s for rate-limit window)"
  sleep "$wait"
done
J="-b /tmp/reg.jar -H Content-Type:application/json"

# Owner assertion (code-reviewer S2): the platform owner account must be able
# to sign in and hold SUPER_ADMIN after every regression run. Credentials are
# the seed defaults (dev: super123) — override via env on custom seeds.
SUPER_EMAIL="${SMOKE_SUPER_EMAIL:-araj.dkg@gmail.com}"
SUPER_PASSWORD="${SMOKE_SUPER_PASSWORD:-${SUPER_ADMIN_PASSWORD:-super123}}"
for i in 1 2 3; do
  scode=$(curl -s -H "$XFF" -c /tmp/super.jar -o /tmp/super-resp.json -w "%{http_code}" -X POST -H 'Content-Type: application/json' -d "{\"email\":\"$SUPER_EMAIL\",\"password\":\"$SUPER_PASSWORD\"}" "$BASE/api/auth/login")
  [ "$scode" = "200" ] && break
  sleep 15
done
[ "$scode" = "200" ] && ok "owner login ($SUPER_EMAIL)" || bad "owner login ($SUPER_EMAIL): $scode"
role=$(curl -s -H "$XFF" -b /tmp/super.jar "$BASE/api/auth/me" | node -e "let s='';process.stdin.on('data',d=>s+=d).on('end',()=>{try{console.log(JSON.parse(s).user.role)}catch{console.log('ERR')}})")
[ "$role" = "SUPER_ADMIN" ] && ok "owner role SUPER_ADMIN" || bad "owner role: $role"
astats=$(curl -s -H "$XFF" -b /tmp/super.jar -o /dev/null -w "%{http_code}" "$BASE/api/admin/stats")
[ "$astats" = "200" ] && ok "owner can read /api/admin/stats" || bad "admin stats: $astats"

echo "== Create flock =="
R=$(curl -s -H "$XFF" $J -X POST -d '{"breed":"Ross308","startDate":"2026-12-20","chickCount":500,"chickCost":38.5,"vaccinationMode":"TEMPLATE","vaccineProgram":"standard","feedPreset":"extended-14ps"}' "$BASE/api/flocks")
FID=$(echo "$R" | node -e "let s='';process.stdin.on('data',d=>s+=d).on('end',()=>{try{const j=JSON.parse(s);console.log(j.id)}catch{console.log('ERR')}})")
[ "$FID" != "ERR" ] && [ -n "$FID" ] && ok "flock created id=$FID" || { bad "flock create: $R"; exit 1; }
curl -s -H "$XFF" $J "$BASE/api/flocks/$FID" | node -e "let s='';process.stdin.on('data',d=>s+=d).on('end',()=>{const j=JSON.parse(s);const ok=(j.vaccines||[]).length>0&&(j.feedPhases||[]).length===4&&j.feedPhases[0].endDay===14;console.log(ok?'VACCINES_SEEDED FEED14_OK':'SEED_FAIL')})" | grep -q "VACCINES_SEEDED FEED14_OK" && ok "14-day pre-starter + standard vaccine program seeded" || bad "program seeding"

echo "== Daily entry =="
R=$(curl -s -H "$XFF" $J -X POST -d '{"mortality":3,"feedKg":25.5,"waterL":48,"tempC":33.2,"avgWeight":0.048}' "$BASE/api/flocks/$FID/entries")
echo "$R" | grep -q '"id"' && ok "entry added (dayNumber auto)" || bad "entry add: $R"
R=$(curl -s -H "$XFF" $J -X POST -d '{"mortality":-5,"feedKg":10,"dayNumber":150}' "$BASE/api/flocks/$FID/entries")  # audit F-08: fresh day, dup-409 fires first otherwise
echo "$R" | grep -q "Mortality must be" && ok "negative mortality rejected" || bad "validation: $R"
R=$(curl -s -H "$XFF" $J -X POST -d '{"dayNumber":500,"feedKg":10}' "$BASE/api/flocks/$FID/entries")
echo "$R" | grep -q "Day number" && ok "day 500 rejected" || bad "validation: $R"

echo "== Feed program (flexible) =="
R=$(curl -s -H "$XFF" $J -X POST -d '{"preset":"standard-10ps"}' "$BASE/api/flocks/$FID/feed-program")
echo "$R" | grep -q '"phases"' && ok "feed program switched to 10-day pre-starter" || bad "feed program: $R"
R=$(curl -s -H "$XFF" $J -X POST -d '{"phases":[{"feedType":"Pre-Starter","days":12},{"feedType":"Starter","days":10},{"feedType":"Grower","days":10},{"feedType":"Finisher","last":true}]}' "$BASE/api/flocks/$FID/feed-program")
echo "$R" | grep -q '"phases"' && ok "custom 12-day pre-starter accepted" || bad "custom feed: $R"

echo "== Vaccine mode =="
R=$(curl -s -H "$XFF" $J -X POST -d '{"mode":"NONE"}' "$BASE/api/flocks/$FID/vaccines")
echo "$R" | grep -q '"mode":"NONE"' && ok "biosecurity-only mode set" || bad "vaccine NONE: $R"
R=$(curl -s -H "$XFF" $J -X POST -d '{"flockId":"'"$FID"'","dayNumber":7,"vaccine":"ND Live","method":"Eye drop"}' "$BASE/api/vaccines")
echo "$R" | grep -q '"id"' && ok "single custom vaccine added (mode flips CUSTOM)" || bad "vaccine add: $R"

echo "== Analysis save =="
R=$(curl -s -H "$XFF" $J -X POST -d '{"flockId":"'"$FID"'","payload":{"count":34,"avgWeight":1.24,"minWeight":1.0,"maxWeight":1.5,"uniformity":88,"cvPercent":7.1,"smallCount":2,"riskLevel":"Low","engine":"builtin-heuristic-v2","recommendations":["Good growth"]}}' "$BASE/api/analyses")
echo "$R" | grep -q '"ok":true' && ok "analysis saved to flock" || bad "analysis save: $R"

echo "== Weather API =="
R=$(curl -s -H "$XFF" $J "$BASE/api/weather?flockId=$FID")
echo "$R" | grep -qE '"(advisories|needsLocation)"' && ok "weather endpoint (advisories or degraded)" || bad "weather: $(echo $R | head -c 120)"

echo "== Shed CRUD =="
R=$(curl -s -H "$XFF" $J -X POST -d '{"name":"Test Shed X","capacity":3000,"areaM2":300}' "$BASE/api/sheds")
SID=$(echo "$R" | node -e "let s='';process.stdin.on('data',d=>s+=d).on('end',()=>{try{console.log(JSON.parse(s).id)}catch{console.log('ERR')}})")
[ "$SID" != "ERR" ] && ok "shed created" || bad "shed create"
R=$(curl -s -H "$XFF" $J -X PATCH -d '{"capacity":3500}' "$BASE/api/sheds/$SID")
echo "$R" | grep -q '"capacity":3500' && ok "shed patched" || bad "shed patch"
R=$(curl -s -H "$XFF" $J -X DELETE "$BASE/api/sheds/$SID")
echo "$R" | grep -q '"ok":true' && ok "shed deleted" || bad "shed delete"

echo "== Flock PATCH + audit =="
R=$(curl -s -H "$XFF" $J -X PATCH -d '{"chickCost":40.25,"notes":"smoke test flock"}' "$BASE/api/flocks/$FID")
echo "$R" | grep -q '"chickCost":40.25' && ok "flock patched" || bad "flock patch"
R=$(curl -s -H "$XFF" $J -X DELETE "$BASE/api/flocks/$FID")
echo "$R" | grep -q '"ok":true' && ok "flock deleted" || bad "flock delete"
AUD_TMP=$(node -e 'const {PrismaClient}=require("@prisma/client");const db=new PrismaClient();(async()=>{const logs=await db.activityLog.findMany({orderBy:{id:"desc"},take:20});const kinds=logs.map(l=>l.action);const need=["flock.create","entry.add","feed.program","vaccine.program","scan.save","flock.update","flock.delete","shed.create","shed.delete"];const missing=need.filter(n=>!kinds.includes(n));console.log(missing.length?("AUDIT_MISSING:"+missing.join(",")):"AUDIT_OK");await db.$disconnect();})()' 2>&1)
echo "$AUD_TMP" | grep -q "AUDIT_OK" && ok "audit trail captured all 9 action kinds" || bad "audit trail: $AUD_TMP"

echo ""
echo "RESULT: $PASS passed, $FAIL failed"
[ "$FAIL" -eq 0 ] && echo "ALL TESTS GREEN" || { echo "SOME TESTS FAILED"; exit 1; }  # audit T1: real exit code
