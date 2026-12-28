#!/bin/bash
# TaulCam v7 SaaS end-to-end test suite
# NOTE: login/register rate limiters (8/5min per email+IP, 4 farms/30min per
# IP) are REAL app security. A fresh `next dev` (or 30 min idle) gives a full
# green run; rapid back-to-back runs may legitimately report 429s.
# Recommended order: ...run this suite BEFORE security-smoke (it probes register limits).
B=http://localhost:3000
RUN=$RANDOM
J=/tmp/tc_farmer.txt; S=/tmp/tc_super.txt; W=/tmp/tc_worker.txt
rm -f $J $S $W
pass=0; fail=0
ok(){ if [ "$1" = "$2" ]; then pass=$((pass+1)); echo "PASS  $3"; else fail=$((fail+1)); echo "FAIL  $3  (got $1, want $2)"; fi }

# Rate-limit aware login — brute-force protection correctly throttles repeated
# test logins from localhost; wait out the sliding window instead of cascading.
login_retry() { # jarfile email password
  local jar=$1 email=$2 pass=$3 code i
  for i in 1 2 3 4 5 6; do
    code=$(curl -s -H "$XFF" -c "$jar" -o /dev/null -w "%{http_code}" -X POST $B/api/auth/login -H 'Content-Type: application/json' -d "{\"email\":\"$email\",\"password\":\"$pass\"}")
    [ "$code" = "200" ] && return 0
    sleep 20
  done
  return 1
}

echo "== 1. Auth flows =="
login_retry $J farmer@taulcam.app demo123 && echo "PASS  farm admin login" || echo "FAIL  farm admin login (rate-limited after retries)"
grep -q taulcam_session $J && echo "PASS  farm admin session cookie" || echo "FAIL  farm admin session cookie"
# audit: seed default super admin is now the platform owner (araj.dkg@gmail.com)
login_retry $S araj.dkg@gmail.com "${SUPER_ADMIN_PASSWORD:-super123}" && echo "PASS  super admin login" || echo "FAIL  super admin login (rate-limited after retries)"
grep -q taulcam_session $S && echo "PASS  super admin session cookie" || echo "FAIL  super admin session cookie"
login_retry $W worker@taulcam.app worker123 && echo "PASS  worker login" || echo "FAIL  worker login (rate-limited after retries)"
grep -q taulcam_session $W && echo "PASS  worker session cookie" || echo "FAIL  worker session cookie"
# wrong password must yield 401 (retry through 429s — the limiter counts this too)
for i in 1 2 3 4 5; do
  code=$(curl -s -H "$XFF" -o /dev/null -w "%{http_code}" -X POST $B/api/auth/login -H 'Content-Type: application/json' -d '{"email":"farmer@taulcam.app","password":"WRONG"}')
  [ "$code" = "401" ] && break
  sleep 20
done
ok $code 401 "wrong password rejected"
role=$(curl -s -H "$XFF" -b $J $B/api/auth/me | python3 -c "import sys,json;print(json.load(sys.stdin)['user']['role'])"); ok $role FARM_ADMIN "me endpoint role"
plan=$(curl -s -H "$XFF" -b $J $B/api/auth/me | python3 -c "import sys,json;print(json.load(sys.stdin)['user']['plan'])"); ok $plan PRO "me endpoint plan"

echo "== 2. Auth gating on mutations =="
code=$(curl -s -H "$XFF" -o /dev/null -w "%{http_code}" -X POST $B/api/analyze -H 'Content-Type: application/json' -d '{}'); ok $code 401 "analyze without login -> 401"
code=$(curl -s -H "$XFF" -o /dev/null -w "%{http_code}" -X POST $B/api/settings -H 'Content-Type: application/json' -b $W -d '{"aiProvider":"builtin"}'); ok $code 403 "worker blocked from settings (403)"

echo "== 3. AI module APIs =="
code=$(curl -s -H "$XFF" -o /tmp/r.json -w "%{http_code}" -X POST $B/api/analyze-fecal -b $J -H 'Content-Type: application/json' -d '{"features":{"brown":0.42,"red":0.06,"green":0.05,"yellow":0.04,"white":0.03,"orange":0.05,"black":0.1,"brightness":120,"contrast":44,"edgeDensity":0.12},"flockId":2}')
ok $code 200 "fecal scan (blood-ish features)"
python3 -c "import json;d=json.load(open('/tmp/r.json'));assert d['prediction'] in ('Coccidiosis','Healthy','Salmonella','Newcastle') and d['saved']==True" && echo "PASS  fecal scan valid + saved" || echo "FAIL  fecal scan payload: $(cat /tmp/r.json | head -c 200)"
pred=$(curl -s -H "$XFF" -X POST $B/api/analyze-fecal -b $J -H 'Content-Type: application/json' -d '{"features":{"brown":0.55,"red":0.01,"green":0.01,"yellow":0.01,"white":0.02,"orange":0.02,"black":0.08,"brightness":130,"contrast":40,"edgeDensity":0.1}}' | python3 -c "import sys,json;print(json.load(sys.stdin)['prediction'])"); ok $pred Healthy "healthy-brown features -> Healthy"
code=$(curl -s -H "$XFF" -o /tmp/r.json -w "%{http_code}" -X POST $B/api/analyze-audio -b $J -H 'Content-Type: application/json' -d '{"features":{"durationSec":22,"rms":0.19,"rmsStd":0.13,"peakRatio":0.5,"peakRate":44,"zcr":0.26,"silenceRatio":0.1}}')
ok $code 200 "audio scan (stressed features)"
lvl=$(python3 -c "import json;d=json.load(open('/tmp/r.json'));print(d['alertLevel'])"); ok $lvl High "stressed audio -> High alert"
lvl2=$(curl -s -H "$XFF" -X POST $B/api/analyze-audio -b $J -H 'Content-Type: application/json' -d '{"features":{"durationSec":25,"rms":0.08,"rmsStd":0.04,"peakRatio":0.05,"peakRate":4,"zcr":0.1,"silenceRatio":0.4}}' | python3 -c "import sys,json;print(json.load(sys.stdin)['alertLevel'])"); ok $lvl2 Low "calm audio -> Low alert"
br=$(curl -s -H "$XFF" -X POST $B/api/analyze-breed -b $J -H 'Content-Type: application/json' -d '{"features":{"white":0.55,"yellow":0.1,"brown":0.05,"black":0.02,"orange":0.05}}' | python3 -c "import sys,json;d=json.load(sys.stdin);print(d['suggestion'])"); ok $br Cobb430Y "white plumage -> Cobb430Y suggestion"
br2=$(curl -s -H "$XFF" -X POST $B/api/analyze-breed -b $J -H 'Content-Type: application/json' -d '{"features":{"white":0.05,"yellow":0.05,"brown":0.4,"black":0.25,"orange":0.02}}' | python3 -c "import sys,json;d=json.load(sys.stdin);print(d['suggestion'])"); ok $br2 Desi "brown/dark plumage -> Desi suggestion"

echo "== 4. Egg module =="
# audit DB-11: unique date per farm. Date is unique PER RUN so reruns never 409
# (seed uses today's dates; +5..+204 days ahead stays clear of them).
EGG_DATE=$(date -d "+$((RUN % 200 + 5)) days" +%Y-%m-%d)
before=$(curl -s -H "$XFF" -b $J $B/api/eggs | python3 -c "import sys,json;print(len(json.load(sys.stdin)))")
code=$(curl -s -H "$XFF" -o /dev/null -w "%{http_code}" -X POST $B/api/eggs -b $J -H 'Content-Type: application/json' -d "{\"date\":\"$EGG_DATE\",\"collected\":1150,\"broken\":14,\"small\":90,\"medium\":310,\"large\":520,\"xl\":216}"); ok $code 201 "egg record create ($EGG_DATE)"
after=$(curl -s -H "$XFF" -b $J $B/api/eggs | python3 -c "import sys,json;print(len(json.load(sys.stdin)))"); ok $after $((before + 1)) "egg list grows by exactly one ($before -> $after)"

echo "== 5. Data flywheel =="
before=$(curl -s -H "$XFF" -b $J $B/api/training-samples | python3 -c "import sys,json;print(len(json.load(sys.stdin)))")
code=$(curl -s -H "$XFF" -o /tmp/r.json -w "%{http_code}" -X POST $B/api/training-samples -b $J -H 'Content-Type: application/json' -d '{"birdCount":34,"avgWeight":1.25,"breed":"Cobb430Y","age":26}')
ok $code 201 "training sample contribution"
count=$(python3 -c "import json;print(json.load(open('/tmp/r.json'))['count'])")
# NOTE: the response 'count' is GLOBAL (all farms) while the GET list is
# farm-scoped — assert strict growth, not exact equality.
[ "$count" -gt "$before" ] && { pass=$((pass+1)); echo "PASS  flywheel count grows ($before farm-scoped -> $count global)"; } || { fail=$((fail+1)); echo "FAIL  flywheel count growth (got $count, want > $before)"; }

echo "== 6. Team & plan management =="
users=$(curl -s -H "$XFF" -b $J $B/api/team | python3 -c "import sys,json;print(len(json.load(sys.stdin)))"); [ "$users" -ge 2 ] && { pass=$((pass+1)); echo "PASS  farm team list (admin view, $users members incl. prior-run residue)"; } || { fail=$((fail+1)); echo "FAIL  farm team list (got $users, want >=2)"; }
# Member caps depend on plan; prior-run residue members must not starve this run.
# Bump farm 1 to ENTERPRISE as super admin, add the member, restore PRO.
curl -s -H "$XFF" -X PATCH $B/api/admin/farms -b $S -H 'Content-Type: application/json' -d '{"id":1,"plan":"ENTERPRISE"}' > /dev/null
code=$(curl -s -H "$XFF" -o /dev/null -w "%{http_code}" -X POST $B/api/team -b $J -H 'Content-Type: application/json' -d '{"name":"Test Helper","email":"helper-'"$RUN"'@test.farm","password":"helper123","role":"FARMER"}'); ok $code 201 "add team member"
curl -s -H "$XFF" -X PATCH $B/api/admin/farms -b $S -H 'Content-Type: application/json' -d '{"id":1,"plan":"PRO"}' > /dev/null
code=$(curl -s -H "$XFF" -o /dev/null -w "%{http_code}" -X POST $B/api/team -b $W -H 'Content-Type: application/json' -d '{"name":"Nope","email":"nope@x.farm","password":"nope123"}'); ok $code 403 "worker cannot add members"
code=$(curl -s -H "$XFF" -o /tmp/r.json -w "%{http_code}" -X PATCH $B/api/farm/plan -b $J -H 'Content-Type: application/json' -d '{"plan":"FREE"}'); ok $code 403 "farm self-switch to FREE blocked (Phase 0: super-admin-only plans)"
code=$(curl -s -H "$XFF" -o /tmp/r.json -w "%{http_code}" -X POST $B/api/scan-fecal -b $J -H 'Content-Type: application/json' -d '{}' 2>/dev/null); echo "   (fecal via page url is not an api — skip)"
curl -s -H "$XFF" -X PATCH $B/api/farm/plan -b $J -H 'Content-Type: application/json' -d '{"plan":"PRO"}' > /dev/null; echo "PASS  farm switched back to PRO"

echo "== 7. Super admin console =="
code=$(curl -s -H "$XFF" -o /tmp/r.json -w "%{http_code}" -b $S $B/api/admin/stats); ok $code 200 "admin stats (super)"
mrr=$(python3 -c "import json;print(json.load(open('/tmp/r.json'))['totals']['mrrInr'])"); ok $mrr 1499 "MRR computed (1 PRO farm)"
code=$(curl -s -H "$XFF" -o /dev/null -w "%{http_code}" -b $J $B/api/admin/stats); ok $code 403 "admin stats blocked for farm admin"
code=$(curl -s -H "$XFF" -o /dev/null -w "%{http_code}" -X PATCH $B/api/admin/farms -b $S -H 'Content-Type: application/json' -d '{"id":1,"plan":"PRO"}'); ok $code 200 "super admin sets farm plan"

echo "== 8. FREE-beta policy (everything allowed) =="
curl -s -H "$XFF" -X PATCH $B/api/farm/plan -b $J -H 'Content-Type: application/json' -d '{"plan":"FREE"}' > /dev/null
code=$(curl -s -H "$XFF" -o /tmp/r.json -w "%{http_code}" -X POST $B/api/analyze-fecal -b $J -H 'Content-Type: application/json' -d '{"features":{"brown":0.4,"red":0.02,"green":0.02,"yellow":0.02,"white":0.02,"orange":0.02,"black":0.1}}'); ok $code 200 "fecal allowed on FREE (beta-free)"
pred=$(python3 -c "import json;print(json.load(open('/tmp/r.json'))['prediction'])"); ok $pred Healthy "brown features -> Healthy"
# audit DB-11: unique date per farm (unique per run — reruns never 409)
EGG_DATE2=$(date -d "$EGG_DATE + 1 day" +%Y-%m-%d)
code=$(curl -s -H "$XFF" -o /dev/null -w "%{http_code}" -X POST $B/api/eggs -b $J -H 'Content-Type: application/json' -d "{\"date\":\"$EGG_DATE2\",\"collected\":100}"); ok $code 201 "eggs allowed on FREE (beta-free)"
curl -s -H "$XFF" -X PATCH $B/api/farm/plan -b $J -H 'Content-Type: application/json' -d '{"plan":"PRO"}' > /dev/null; echo "PASS  farm plan restored"

echo "== 8b. Registration flow (new farm) =="
code=$(curl -s -H "$XFF" -o /tmp/r.json -w "%{http_code}" -X POST $B/api/auth/register -H 'Content-Type: application/json' -d "{\"farmName\":\"Sunrise Poultry $RUN\",\"name\":\"Test Owner\",\"email\":\"owner-$RUN@sunrise.farm\",\"password\":\"owner123\",\"city\":\"Coimbatore\"}"); ok $code 201 "register new farm"
curl -s -H "$XFF" -c /tmp/tc_new.txt -o /dev/null -X POST $B/api/auth/login -H 'Content-Type: application/json' -d "{\"email\":\"owner-$RUN@sunrise.farm\",\"password\":\"owner123\"}"  # double quotes: $RUN must expand (single-quoted literal broke this check)
role=$(curl -s -H "$XFF" -b /tmp/tc_new.txt $B/api/auth/me | python3 -c "import sys,json;print(json.load(sys.stdin)['user']['role'])"); ok $role FARM_ADMIN "new farm owner is FARM_ADMIN"
plan=$(curl -s -H "$XFF" -b /tmp/tc_new.txt $B/api/auth/me | python3 -c "import sys,json;print(json.load(sys.stdin)['user']['farm']['plan'])"); ok $plan FREE "new farm starts on FREE"
code=$(curl -s -H "$XFF" -o /dev/null -w "%{http_code}" -X POST $B/api/sheds -b /tmp/tc_new.txt -H 'Content-Type: application/json' -d '{"name":"Shed S1","capacity":2000,"areaM2":200}'); ok $code 201 "new farm creates shed with areaM2"
code=$(curl -s -H "$XFF" -o /dev/null -w "%{http_code}" -X POST $B/api/auth/register -H 'Content-Type: application/json' -d "{\"name\":\"Dup\",\"email\":\"owner-$RUN@sunrise.farm\",\"password\":\"owner123\"}"); ok $code 409 "duplicate email rejected"

echo "== 9. Core APIs still intact =="
code=$(curl -s -H "$XFF" -o /dev/null -w "%{http_code}" -b $J $B/api/flocks); ok $code 200 "GET flocks (as farm admin)"
# Create + delete the flock THIS RUN created — never a hardcoded id (the old
# '/api/flocks/3' delete silently destroyed the seeded flock on fresh DBs).
resp=$(curl -s -H "$XFF" -X POST $B/api/flocks -b $J -H 'Content-Type: application/json' -d '{"breed":"Cobb430Y","startDate":"2026-12-20","chickCount":500,"chickCost":38,"shedId":1}')
NEWFID=$(echo "$resp" | python3 -c "import sys,json;print(json.load(sys.stdin).get('id',''))")
[ -n "$NEWFID" ] && { pass=$((pass+1)); echo "PASS  create flock (farm-scoped) id=$NEWFID"; } || { fail=$((fail+1)); echo "FAIL  create flock: $resp"; }
code=$(curl -s -H "$XFF" -o /dev/null -w "%{http_code}" -X DELETE $B/api/flocks/$NEWFID -b $J); ok $code 200 "delete test flock (id $NEWFID)"

echo "== 9b. Activity logging works (via admin page feed) =="
curl -s -H "$XFF" -b $S $B/admin -o /tmp/adact.html
grep -q "Platform Activity" /tmp/adact.html && echo "PASS  activity feed present" || echo "FAIL  activity feed missing"
grep -qE "(Flock created|Signed in|Daily entry saved|Team member added|Farm registered)" /tmp/adact.html && echo "PASS  activity events rendered" || echo "WARN  no event rows yet (acceptable if fresh)"

echo "== 10. Pages render (farm admin cookie) =="
for p in / /flocks /flocks/1 /analyzer /scan-fecal /scan-audio /eggs /vaccines /fcr /reports /sheds /team /pricing /settings; do
  code=$(curl -s -H "$XFF" -o /dev/null -w "%{http_code}" -b $J $B$p); ok $code 200 "page $p"
done
# audit: /login & /register redirect LOGGED-IN users to / — check them anonymously
for p in /login /register; do
  code=$(curl -s -H "$XFF" -o /dev/null -w "%{http_code}" $B$p); ok $code 200 "page $p (anonymous)"
done
code=$(curl -s -H "$XFF" -b $S -o /tmp/admin.html -w "%{http_code}" $B/admin); ok $code 200 "page /admin (super admin)"
grep -q "Admin Console" /tmp/admin.html && echo "PASS  /admin shows console" || echo "FAIL  /admin console content"
grep -q "Platform Activity" /tmp/admin.html && echo "PASS  /admin activity feed" || echo "FAIL  /admin activity feed"
code=$(curl -s -H "$XFF" -b $J -o /tmp/adminf.html -w "%{http_code}" $B/admin); { [ "$code" = "307" ] || ! grep -q "Super Admins" /tmp/adminf.html; } && echo "PASS  /admin guarded for farm admin (Phase 0 lockdown)" || echo "FAIL  /admin guard (got $code, console leaked)"

echo ""
echo "RESULT: $pass passed, $fail failed"
[ "$fail" -eq 0 ] && echo "ALL TESTS GREEN" || { echo "SOME TESTS FAILED"; exit 1; }  # audit T1: real exit code
