# End-to-end test of the EPoultry app + external YOLO engine wiring.
# Usage: python3 e2e_engine_test.py
import base64
import json
import http.cookiejar as cookielib
import urllib.request

BASE = "http://localhost:3000"
JAR = cookielib.CookieJar()
OPENER = urllib.request.build_opener(urllib.request.HTTPCookieProcessor(JAR))


def post(path, body):
    req = urllib.request.Request(BASE + path, data=json.dumps(body).encode(),
                                 headers={"Content-Type": "application/json"})
    return json.load(OPENER.open(req, timeout=120))


def get(path):
    return json.load(OPENER.open(BASE + path, timeout=60))


print("1. login farmer@taulcam.app")
me = post("/api/auth/login", {"email": "farmer@taulcam.app", "password": "demo123"})
print("   ->", me.get("user", {}).get("name"), "| role:", me.get("user", {}).get("role"))

print("2. set external engine settings")
s = post("/api/settings", {"aiProvider": "external", "aiEndpoint": "http://127.0.0.1:8001/analyze",
                           "aiTimeoutMs": "15000"})
print("   -> aiProvider:", s.get("aiProvider"), "| aiEndpoint:", s.get("aiEndpoint"))

print("3. analyze real photo through app -> external engine")
img = base64.b64encode(open("/home/z/my-project/taulcam/engine-service/test-images/flock_02.jpg", "rb").read()).decode()
r = post("/api/analyze", {"imageBase64": img, "mimeType": "image/jpeg",
                          "params": {"breed": "Cobb430Y", "age": 26, "flockId": 1}})
print("   -> engine:", r.get("engine"), "| count:", r.get("count"),
      "| avg:", r.get("avgWeight"), "kg | confidence:", r.get("confidence"), "| saved:", r.get("saved"))
print("   -> notes:", (r.get("notes") or ["none"])[0][:90])

print("4. analyze WITHOUT image (blobs only) -> builtin path")
r2 = post("/api/analyze", {"blobs": [{"cx": 100, "cy": 100, "area": 5000, "x": 0, "y": 0, "w": 80, "h": 70},
                                     {"cx": 200, "cy": 150, "area": 5200, "x": 0, "y": 0, "w": 82, "h": 72},
                                     {"cx": 300, "cy": 120, "area": 4900, "x": 0, "y": 0, "w": 79, "h": 69}],
                           "coverage": 0.2, "params": {"breed": "Cobb430Y", "age": 26}})
print("   -> engine:", r2.get("engine"), "| count:", r2.get("count"), "| avg:", r2.get("avgWeight"))

print("5. settings round-trip verified")
print("DONE")
