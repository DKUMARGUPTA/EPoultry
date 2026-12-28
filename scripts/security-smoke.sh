#!/usr/bin/env bash
# EPoultry enterprise security smoke test — run against localhost:3000 dev server.
set -u
BASE="http://localhost:3000"
XFF="X-Forwarded-For: 10.77.0.3"
# Explicit absolute DATABASE_URL for the node -e clean-up step (PrismaClient's
# relative-path resolution differs between contexts — see deploy notes).
export DATABASE_URL="${DATABASE_URL:-file:$(cd "$(dirname "$0")/.." && pwd)/prisma/dev.db}"
PASS=0; FAIL=0
ok(){ PASS=$((PASS+1)); echo "  PASS  $1"; }
bad(){ FAIL=$((FAIL+1)); echo "  FAIL  $1  (got: $2, want: $3)"; }
check(){ local desc="$1" got="$2" want="$3"; if [ "$got" = "$want" ]; then ok "$desc"; else bad "$desc" "$got" "$want"; fi; }

echo "== 1. Unauthenticated API access =="
c=$(curl -s -H "$XFF" -o /dev/null -w "%{http_code}" "$BASE/api/flocks");            check "GET /api/flocks anon" "$c" "401"
c=$(curl -s -H "$XFF" -o /dev/null -w "%{http_code}" "$BASE/api/flocks/1");          check "GET /api/flocks/1 anon" "$c" "401"
c=$(curl -s -H "$XFF" -o /dev/null -w "%{http_code}" -X DELETE "$BASE/api/flocks/1");check "DELETE /api/flocks/1 anon" "$c" "401"
c=$(curl -s -H "$XFF" -o /dev/null -w "%{http_code}" -X POST -H 'Content-Type: application/json' -d '{}' "$BASE/api/analyses");check "POST /api/analyses anon" "$c" "401"
c=$(curl -s -H "$XFF" -o /dev/null -w "%{http_code}" -X DELETE "$BASE/api/entries/1");check "DELETE /api/entries/1 anon" "$c" "401"
c=$(curl -s -H "$XFF" -o /dev/null -w "%{http_code}" "$BASE/api/sheds");             check "GET /api/sheds anon" "$c" "401"
c=$(curl -s -H "$XFF" -o /dev/null -w "%{http_code}" -X PATCH -H 'Content-Type: application/json' -d '{"name":"hax"}' "$BASE/api/sheds/1"); check "PATCH /api/sheds/1 anon" "$c" "401"
c=$(curl -s -H "$XFF" -o /dev/null -w "%{http_code}" -X DELETE "$BASE/api/eggs/1");  check "DELETE /api/eggs/1 anon" "$c" "401"
c=$(curl -s -H "$XFF" -o /dev/null -w "%{http_code}" -X DELETE "$BASE/api/vaccines/1"); check "DELETE /api/vaccines/1 anon" "$c" "401"
c=$(curl -s -H "$XFF" -o /dev/null -w "%{http_code}" -X POST -H 'Content-Type: application/json' -d '{"endpoint":"http://169.254.169.254/"}' "$BASE/api/settings/test"); check "SSRF-test anon" "$c" "401"

echo "== 2. Health & headers =="
c=$(curl -s -H "$XFF" -o /dev/null -w "%{http_code}" "$BASE/api/health");            check "GET /api/health" "$c" "200"
hdr=$(curl -sI "$BASE/api/health" | tr -d '\r' | grep -ci "x-content-type-options: nosniff"); check "security header set" "$hdr" "1"
pw=$(curl -sI "$BASE/api/health" | tr -d '\r' | grep -ci "x-powered-by");  check "x-powered-by hidden" "$pw" "0"

echo "== 3. Page gate (middleware) =="
loc=$(curl -s -H "$XFF" -o /dev/null -w "%{http_code}|%{redirect_url}" "$BASE/flocks"); echo "$loc" | grep -q "307|http.*/login" && ok "GET /flocks anon -> /login" || bad "GET /flocks anon" "$loc" "307 /login"
loc=$(curl -s -H "$XFF" -o /dev/null -w "%{http_code}|%{redirect_url}" "$BASE/analyzer"); echo "$loc" | grep -q "307|http.*/login" && ok "GET /analyzer anon -> /login" || bad "GET /analyzer anon" "$loc" "307 /login"
loc=$(curl -s -H "$XFF" -b /tmp/farmer.jar -w "\n%{http_code}|%{redirect_url}" "$BASE/admin"); echo "$loc" | grep -qE "307\|http.*/|NEXT_REDIRECT" && ok "GET /admin as farm admin -> /" || bad "GET /admin as farm admin" "$(echo "$loc"|tail -1)" "307 or NEXT_REDIRECT"
c=$(curl -s -H "$XFF" -o /dev/null -w "%{http_code}" "$BASE/");                      check "GET / anon (landing)" "$c" "200"
c=$(curl -s -H "$XFF" -o /dev/null -w "%{http_code}" "$BASE/pricing");               check "GET /pricing anon" "$c" "200"
c=$(curl -s -H "$XFF" -o /dev/null -w "%{http_code}" "$BASE/login");                 check "GET /login anon" "$c" "200"

echo "== 4. Farmer session =="
curl -s -H "$XFF" -c /tmp/farmer.jar -X POST -H 'Content-Type: application/json' -d '{"email":"farmer@taulcam.app","password":"demo123"}' "$BASE/api/auth/login" > /tmp/login.json
c=$(node -e "const d=require('/tmp/login.json');console.log(d.user?'ok':'no')" 2>/dev/null); check "farmer login" "$c" "ok"
n=$(curl -s -H "$XFF" -b /tmp/farmer.jar "$BASE/api/flocks" | node -e "let s='';process.stdin.on('data',d=>s+=d).on('end',()=>{try{const j=JSON.parse(s);console.log(Array.isArray(j)?j.length:'ERR')}catch{console.log('ERR')}})")
if [ "$n" != "ERR" ] && [ "$n" != "" ]; then ok "GET /api/flocks (scoped list, $n flocks)"; else bad "GET /api/flocks" "$n" "number"; fi
c=$(curl -s -H "$XFF" -b /tmp/farmer.jar -o /dev/null -w "%{http_code}" "$BASE/api/flocks/1"); check "GET /api/flocks/1 owner" "$c" "200"
c=$(curl -s -H "$XFF" -b /tmp/farmer.jar -o /dev/null -w "%{http_code}" "$BASE/api/flocks/99999"); check "GET /api/flocks/99999" "$c" "404"
c=$(curl -s -H "$XFF" -b /tmp/farmer.jar -o /dev/null -w "%{http_code}" "$BASE/flocks"); check "GET /flocks page with session" "$c" "200"
c=$(curl -s -H "$XFF" -b /tmp/farmer.jar -o /dev/null -w "%{http_code}" "$BASE/api/admin/stats"); check "GET /api/admin/stats as farm admin" "$c" "403"

echo "== 5. Cross-tenancy =="
# register a second farm, try to touch farm 1's flock id 1
curl -s -H "$XFF" -c /tmp/other.jar -X POST -H 'Content-Type: application/json' -d '{"name":"Other Owner","email":"otherfarm@test.local","password":"otherpass1","farmName":"Other Farm"}' "$BASE/api/auth/register" > /tmp/reg.json
c=$(node -e "const d=require('/tmp/reg.json');console.log(d.user?'ok':'no')" 2>/dev/null); check "second farm register" "$c" "ok"
c=$(curl -s -H "$XFF" -b /tmp/other.jar -o /dev/null -w "%{http_code}" "$BASE/api/flocks/1");  check "foreign flock GET -> opaque 404" "$c" "404"
c=$(curl -s -H "$XFF" -b /tmp/other.jar -o /dev/null -w "%{http_code}" -X DELETE "$BASE/api/flocks/1"); check "foreign flock DELETE -> opaque 404" "$c" "404"
c=$(curl -s -H "$XFF" -b /tmp/other.jar -o /dev/null -w "%{http_code}" -X POST -H 'Content-Type: application/json' -d '{"dayNumber":5,"feedKg":10}' "$BASE/api/flocks/1/entries"); check "foreign entry POST -> opaque 404" "$c" "404"
c=$(curl -s -H "$XFF" -b /tmp/other.jar -o /dev/null -w "%{http_code}" -X DELETE "$BASE/api/entries/1"); check "foreign entry DELETE -> opaque 404" "$c" "404"
c=$(curl -s -H "$XFF" -b /tmp/other.jar -o /dev/null -w "%{http_code}" -X DELETE "$BASE/api/eggs/1"); check "foreign egg DELETE -> opaque 404" "$c" "404"
c=$(curl -s -H "$XFF" -b /tmp/other.jar -o /dev/null -w "%{http_code}" -X POST -H 'Content-Type: application/json' -d '{"flockId":1,"payload":{"count":2,"avgWeight":1}}' "$BASE/api/analyses"); check "foreign analysis save -> opaque 404" "$c" "404"

echo "== 6. Rate limiting =="
codes=""
for i in 1 2 3 4 5 6 7 8 9 10; do
  r=$(curl -s -H "$XFF" -o /dev/null -w "%{http_code}" -X POST -H 'Content-Type: application/json' -d '{"email":"farmer@taulcam.app","password":"wrongpass"}' "$BASE/api/auth/login")
  codes="$codes $r"
done
echo "$codes" | grep -q " 429" && ok "login brute-force -> 429 after threshold" || bad "rate limit" "$codes" "... 429"

echo "== 7. Registration policy =="
c=$(curl -s -H "$XFF" -X POST -H 'Content-Type: application/json' -d '{"name":"Weak","email":"weak@test.local","password":"short1"}' "$BASE/api/auth/register" -o /dev/null -w "%{http_code}"); check "weak password rejected" "$c" "400"
c=$(curl -s -H "$XFF" -X POST -H 'Content-Type: application/json' -d '{"name":"Bad","email":"notanemail","password":"goodpass1"}' "$BASE/api/auth/register" -o /dev/null -w "%{http_code}"); check "bad email rejected" "$c" "400"

echo "== 8. SSRF guard (admin) =="
c=$(curl -s -H "$XFF" -b /tmp/farmer.jar -X POST -H 'Content-Type: application/json' -d '{"endpoint":"http://169.254.169.254/latest/meta-data/"}' "$BASE/api/settings/test"); echo "$c" | grep -q "Blocked" && ok "metadata endpoint blocked" || bad "ssrf metadata" "$c" "Blocked"
c=$(curl -s -H "$XFF" -b /tmp/farmer.jar -X POST -H 'Content-Type: application/json' -d '{"endpoint":"file:///etc/passwd"}' "$BASE/api/settings/test"); echo "$c" | grep -q "Blocked" && ok "file:// blocked" || bad "ssrf file" "$c" "Blocked"

echo "== 9. Clean-up test accounts =="
node -e "
const {PrismaClient}=require('@prisma/client');
const db=new PrismaClient();
(async()=>{
  const u=await db.user.findUnique({where:{email:'otherfarm@test.local'}});
  if(u){ await db.session.deleteMany({where:{userId:u.id}}); await db.user.delete({where:{id:u.id}}); const f=await db.farm.findUnique({where:{id:u.farmId}}); if(f&&f.name==='Other Farm'){await db.farm.delete({where:{id:f.id}});} }
  const w=await db.user.deleteMany({where:{email:{in:['weak@test.local','bad@test.local']}}});
  console.log('cleanup done');
  await db.\$disconnect();
})();" 2>/dev/null || true

# ---- audit T7: session lifecycle (logout kills the session; garbage cookie = 401) ----
check "me before logout"   "$(curl -s -H "$XFF" -o /dev/null -w "%{http_code}" -b /tmp/farmer.jar "$BASE/api/auth/me")" "200"
check "logout"             "$(curl -s -H "$XFF" -o /dev/null -w "%{http_code}" -b /tmp/farmer.jar -X POST "$BASE/api/auth/logout")" "200"
check "me after logout"    "$(curl -s -H "$XFF" -o /dev/null -w "%{http_code}" -b /tmp/farmer.jar "$BASE/api/auth/me")" "401"
check "garbage cookie"     "$(curl -s -H "$XFF" -o /dev/null -w "%{http_code}" -H 'Cookie: taulcam_session=deadbeefdeadbeef' "$BASE/api/auth/me")" "401"

echo ""
echo "RESULT: $PASS passed, $FAIL failed"
[ "$FAIL" -eq 0 ] && echo "ALL TESTS GREEN" || { echo "SOME TESTS FAILED"; exit 1; }  # audit T1: real exit code
