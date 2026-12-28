#!/usr/bin/env bash
# Auth-flow e2e — password reset + change-password + middleware login-trap fix.
# Run against localhost:3000 (test-all.sh lane 6 starts the server; standalone
# runs work too if a server + fresh DB is up and SUPER_ADMIN_PASSWORD is set).
set -u
BASE="http://localhost:3000"
XFF="X-Forwarded-For: 10.77.0.1"
RUN="$(date +%s%N | tail -c 9)"
ADMIN_EMAIL="authflow-$RUN@test.local"
MEMBER_EMAIL="authflow-m-$RUN@test.local"
ADMIN_PASS="farmPass1"
NEW_PASS="newFarm99"
MEMBER_PASS="member01"
MEMBER_NEW="member99x"
SUPER_EMAIL="${SUPER_ADMIN_EMAIL:-araj.dkg@gmail.com}"
SUPER_PASS="${SUPER_ADMIN_PASSWORD:-}"

PASS=0; FAIL=0
ok(){ PASS=$((PASS+1)); echo "  PASS  $1"; }
bad(){ FAIL=$((FAIL+1)); echo "  FAIL  $1  (got: $2)"; }
code(){ curl -s -H "$XFF" -o /dev/null -w "%{http_code}" "$@"; }

echo "== 1. Public pages (landing redesign + reset page) =="
c=$(code "$BASE/"); [ "$c" = "200" ] && ok "GET / anon" || bad "GET / anon" "$c"
curl -s -H "$XFF" "$BASE/" | grep -q "Run every batch on" && ok "landing hero copy present" || bad "landing hero copy" "missing"
curl -s -H "$XFF" "$BASE/" | grep -q "Create your free farm" && ok "landing CTA present" || bad "landing CTA" "missing"
curl -s -H "$XFF" "$BASE/" | grep -qi "Six modules" && ok "landing features section" || bad "landing features section" "missing"
c=$(code "$BASE/reset"); [ "$c" = "200" ] && ok "GET /reset public" || bad "GET /reset public" "$c"
curl -s -H "$XFF" "$BASE/login" | grep -q "Sign in to EPoultry" && ok "login page brand" || bad "login page brand" "missing"

echo "== 2. Middleware stale-cookie trap (regression: /login must never bounce-loop) =="
c=$(curl -s -H "$XFF" -o /dev/null -w "%{http_code}" -H "Cookie: taulcam_session=stale-garbage-value" "$BASE/login")
[ "$c" = "200" ] && ok "stale cookie still reaches login form (200, no 307)" || bad "stale cookie /login" "$c (want 200)"
c=$(curl -s -H "$XFF" -o /dev/null -w "%{http_code}" -H "Cookie: taulcam_session=stale-garbage-value" "$BASE/register")
[ "$c" = "200" ] && ok "stale cookie reaches register" || bad "stale cookie /register" "$c (want 200)"
c=$(code "$BASE/flocks"); [ "$c" = "307" ] && ok "protected page still gates anon" || bad "GET /flocks anon" "$c (want 307)"

echo "== 3. Register farm admin =="
c=$(curl -s -H "$XFF" -c /tmp/af-admin.jar -X POST -H 'Content-Type: application/json' \
  -d "{\"farmName\":\"AuthFlow Farm $RUN\",\"name\":\"AF Admin\",\"email\":\"$ADMIN_EMAIL\",\"password\":\"$ADMIN_PASS\"}" \
  -o /tmp/af-reg.json -w "%{http_code}" "$BASE/api/auth/register")
[ "$c" = "201" ] && ok "register farm (201)" || bad "register farm" "$c"
c=$(curl -s -H "$XFF" -b /tmp/af-admin.jar -o /dev/null -w "%{http_code}" "$BASE/api/auth/me")
[ "$c" = "200" ] && ok "session cookie works (/me 200)" || bad "/me with cookie" "$c"

echo "== 4. Change password (Settings flow) =="
c=$(curl -s -H "$XFF" -b /tmp/af-admin.jar -X POST -H 'Content-Type: application/json' \
  -d '{"currentPassword":"wrongpass1","newPassword":"'"$NEW_PASS"'"}' \
  -o /dev/null -w "%{http_code}" "$BASE/api/auth/change-password")
[ "$c" = "400" ] && ok "change-password wrong current rejected" || bad "change-password wrong current" "$c (want 400)"
c=$(curl -s -H "$XFF" -b /tmp/af-admin.jar -X POST -H 'Content-Type: application/json' \
  -d '{"currentPassword":"'"$ADMIN_PASS"'","newPassword":"weak"}' \
  -o /dev/null -w "%{http_code}" "$BASE/api/auth/change-password")
[ "$c" = "400" ] && ok "change-password weak new rejected" || bad "change-password weak new" "$c (want 400)"
c=$(curl -s -H "$XFF" -b /tmp/af-admin.jar -X POST -H 'Content-Type: application/json' \
  -d '{"currentPassword":"'"$ADMIN_PASS"'","newPassword":"'"$NEW_PASS"'"}' \
  -o /dev/null -w "%{http_code}" "$BASE/api/auth/change-password")
[ "$c" = "200" ] && ok "change-password succeeds" || bad "change-password success" "$c (want 200)"
c=$(curl -s -H "$XFF" -X POST -H 'Content-Type: application/json' -d "{\"email\":\"$ADMIN_EMAIL\",\"password\":\"$ADMIN_PASS\"}" \
  -o /dev/null -w "%{http_code}" "$BASE/api/auth/login")
[ "$c" = "401" ] && ok "old password dead after change" || bad "old password login" "$c (want 401)"
c=$(curl -s -H "$XFF" -c /tmp/af-admin.jar -X POST -H 'Content-Type: application/json' -d "{\"email\":\"$ADMIN_EMAIL\",\"password\":\"$NEW_PASS\"}" \
  -o /dev/null -w "%{http_code}" "$BASE/api/auth/login")
[ "$c" = "200" ] && ok "new password works" || bad "new password login" "$c (want 200)"

echo "== 5. Team-issued one-time reset link =="
c=$(curl -s -H "$XFF" -b /tmp/af-admin.jar -X POST -H 'Content-Type: application/json' -d "{\"id\":999999}" \
  -o /dev/null -w "%{http_code}" "$BASE/api/team/reset")
[ "$c" = "404" ] && ok "reset for unknown user -> 404" || bad "reset unknown user" "$c (want 404)"
c=$(curl -s -H "$XFF" -b /tmp/af-admin.jar -X POST -H 'Content-Type: application/json' -d '{"id":"x"}' \
  -o /dev/null -w "%{http_code}" "$BASE/api/team/reset")
[ "$c" = "400" ] && ok "reset with garbage id -> 400" || bad "reset garbage id" "$c (want 400)"
# self-reset blocked for farm admins (they have Settings → change password)
curl -s -H "$XFF" -b /tmp/af-admin.jar "$BASE/api/auth/me" -o /tmp/af-me.json
SELF_ID=$(python3 -c "import json;print(json.load(open('/tmp/af-me.json'))['user']['id'])")
c=$(curl -s -H "$XFF" -b /tmp/af-admin.jar -X POST -H 'Content-Type: application/json' -d "{\"id\":$SELF_ID}" \
  -o /tmp/af-self.json -w "%{http_code}" "$BASE/api/team/reset")
[ "$c" = "400" ] && ok "farm-admin self-reset redirected to Settings (400)" || bad "farm-admin self-reset" "$c (want 400)"

# add member, then issue a real reset link for them
c=$(curl -s -H "$XFF" -b /tmp/af-admin.jar -X POST -H 'Content-Type: application/json' \
  -d "{\"name\":\"AF Member\",\"email\":\"$MEMBER_EMAIL\",\"password\":\"$MEMBER_PASS\",\"role\":\"FARMER\"}" \
  -o /tmp/af-member.json -w "%{http_code}" "$BASE/api/team")
[ "$c" = "201" ] && ok "add team member (201)" || bad "add member" "$c"
MEMBER_ID=$(python3 -c "import json;print(json.load(open('/tmp/af-member.json'))['member']['id'])")
c=$(curl -s -H "$XFF" -b /tmp/af-admin.jar -X POST -H 'Content-Type: application/json' -d "{\"id\":$MEMBER_ID}" \
  -o /tmp/af-reset.json -w "%{http_code}" "$BASE/api/team/reset")
[ "$c" = "200" ] && ok "reset link issued for member (200)" || bad "reset link issue" "$c"
RESET_URL=$(python3 -c "import json;d=json.load(open('/tmp/af-reset.json'));print(d.get('resetUrl',''))")
echo "$RESET_URL" | grep -q "^/reset?token=" && ok "resetUrl shape correct" || bad "resetUrl shape" "$RESET_URL"
TOKEN="${RESET_URL#*token=}"
[ "${#TOKEN}" -ge 20 ] && ok "token length sane (>=20)" || bad "token length" "${#TOKEN}"

# issuance alone must NOT invalidate the member's current password
c=$(curl -s -H "$XFF" -X POST -H 'Content-Type: application/json' -d "{\"email\":\"$MEMBER_EMAIL\",\"password\":\"$MEMBER_PASS\"}" \
  -o /dev/null -w "%{http_code}" "$BASE/api/auth/login")
[ "$c" = "200" ] && ok "member old password still works after issuance" || bad "member old password post-issuance" "$c (want 200)"

echo "== 6. Consume the reset token (public /api/auth/reset) =="
c=$(curl -s -H "$XFF" -X POST -H 'Content-Type: application/json' -d "{\"token\":\"$TOKEN\",\"password\":\"short1\"}" \
  -o /dev/null -w "%{http_code}" "$BASE/api/auth/reset")
[ "$c" = "400" ] && ok "weak new password rejected" || bad "reset weak password" "$c (want 400)"
c=$(curl -s -H "$XFF" -X POST -H 'Content-Type: application/json' -d "{\"token\":\"totally-garbage-token-value\",\"password\":\"$MEMBER_NEW\"}" \
  -o /dev/null -w "%{http_code}" "$BASE/api/auth/reset")
[ "$c" = "400" ] && ok "garbage token rejected" || bad "garbage token" "$c (want 400)"
c=$(curl -s -H "$XFF" -X POST -H 'Content-Type: application/json' -d "{\"token\":\"$TOKEN\",\"password\":\"$MEMBER_NEW\"}" \
  -o /dev/null -w "%{http_code}" "$BASE/api/auth/reset")
[ "$c" = "200" ] && ok "valid token consumed (200)" || bad "valid token consume" "$c (want 200)"
c=$(curl -s -H "$XFF" -X POST -H 'Content-Type: application/json' -d "{\"token\":\"$TOKEN\",\"password\":\"another99y\"}" \
  -o /dev/null -w "%{http_code}" "$BASE/api/auth/reset")
[ "$c" = "400" ] && ok "token reuse rejected (single-use)" || bad "token reuse" "$c (want 400)"
c=$(curl -s -H "$XFF" -X POST -H 'Content-Type: application/json' -d "{\"email\":\"$MEMBER_EMAIL\",\"password\":\"$MEMBER_PASS\"}" \
  -o /dev/null -w "%{http_code}" "$BASE/api/auth/login")
[ "$c" = "401" ] && ok "member old password dead after reset" || bad "member old password after reset" "$c (want 401)"
c=$(curl -s -H "$XFF" -X POST -H 'Content-Type: application/json' -d "{\"email\":\"$MEMBER_EMAIL\",\"password\":\"$MEMBER_NEW\"}" \
  -o /dev/null -w "%{http_code}" "$BASE/api/auth/login")
[ "$c" = "200" ] && ok "member new password works" || bad "member new password" "$c (want 200)"

echo "== 7. Super-admin self-reset escape hatch (owner lockout) =="
if [ -n "$SUPER_PASS" ]; then
  c=$(curl -s -H "$XFF" -c /tmp/af-super.jar -X POST -H 'Content-Type: application/json' -d "{\"email\":\"$SUPER_EMAIL\",\"password\":\"$SUPER_PASS\"}" \
    -o /dev/null -w "%{http_code}" "$BASE/api/auth/login")
  if [ "$c" = "200" ]; then
    curl -s -H "$XFF" -b /tmp/af-super.jar "$BASE/api/auth/me" -o /tmp/af-super-me.json
    SUPER_ID=$(python3 -c "import json;print(json.load(open('/tmp/af-super-me.json'))['user']['id'])")
    c=$(curl -s -H "$XFF" -b /tmp/af-super.jar -X POST -H 'Content-Type: application/json' -d "{\"id\":$SUPER_ID}" \
      -o /tmp/af-super-reset.json -w "%{http_code}" "$BASE/api/team/reset")
    [ "$c" = "200" ] && ok "super-admin self-reset link issued" || bad "super-admin self-reset" "$c"
    python3 -c "import json;d=json.load(open('/tmp/af-super-reset.json'));assert d['resetUrl'].startswith('/reset?token=')" \
      && ok "super-admin resetUrl valid (link intentionally NOT consumed)" || bad "super-admin resetUrl" "bad shape"
  else
    echo "  SKIP  super-admin login failed ($c) — is SUPER_ADMIN_PASSWORD set for the seed?"
  fi
else
  echo "  SKIP  SUPER_ADMIN_PASSWORD not set — seed the super admin to test this lane"
fi

echo
if [ "$FAIL" = "0" ]; then echo "AUTH-FLOW GREEN ($PASS checks)"; else echo "AUTH-FLOW RED ($FAIL failures, $PASS passed)"; exit 1; fi
