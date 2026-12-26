# Test all real photos through the YOLO engine service + save annotated QA copies.
# Usage: /home/z/.venv/bin/python3 test_engine.py
import base64
import glob
import json
import urllib.request

import cv2

ENGINE = "http://127.0.0.1:8001/analyze"
EXPECTED_KG = 1.25
DEST = "/home/z/my-project/taulcam/engine-service/test-images"

model = None  # lazy


def call_engine(path, mime="image/jpeg"):
    img = base64.b64encode(open(path, "rb").read()).decode()
    body = json.dumps({
        "image": img, "mimeType": mime,
        "params": {"breed": "Cobb430Y", "age": 26, "expectedKg": EXPECTED_KG},
    }).encode()
    req = urllib.request.Request(ENGINE, data=body, headers={"Content-Type": "application/json"})
    return json.load(urllib.request.urlopen(req, timeout=120))


def annotate(src, birds, out):
    """Draw the service's boxes on the image for visual QA."""
    global model
    import numpy as np
    from ultralytics import YOLO
    if model is None:
        model = YOLO("yolov8n.pt")
    img = cv2.imread(src)
    if img is None:
        return
    h, w = img.shape[:2]
    if max(h, w) > 1280:  # same scaling as server
        s = 1280 / max(h, w)
        img = cv2.resize(img, (int(w * s), int(h * s)))
    for b in birds:
        x1, y1, x2, y2 = [int(v) for v in b["bbox"]]
        cv2.rectangle(img, (x1, y1), (x2, y2), (0, 220, 0), 3)
        cv2.putText(img, f"{b['weight_kg']}kg", (x1, max(12, y1 - 8)),
                    cv2.FONT_HERSHEY_SIMPLEX, 0.7, (0, 220, 0), 2)
    cv2.imwrite(out, img)


print(f"{'image':<22}{'count':>6}{'avg_conf':>10}{'avg_kg':>8}{'took_ms':>9}")
summary = []
for path in sorted(glob.glob(f"{DEST}/flock_*.jpg")):
    try:
        r = call_engine(path)
        confs = [b["confidence"] for b in r["birds"]]
        wts = [b["weight_kg"] for b in r["birds"]]
        avg_conf = sum(confs) / len(confs) if confs else 0
        avg_wt = sum(wts) / len(wts) if wts else 0
        name = path.split("/")[-1]
        print(f"{name:<22}{r['count']:>6}{avg_conf:>10.2f}{avg_wt:>8.2f}{r['took_ms']:>9}")
        summary.append({"name": name, "count": r["count"], "avg_conf": avg_conf, "avg_wt": avg_wt})
        if r["count"]:
            annotate(path, r["birds"], path.replace(".jpg", "_annotated.jpg"))
    except Exception as e:
        print(f"{path.split('/')[-1]:<22}  FAIL {str(e)[:80]}")

json.dump(summary, open(f"{DEST}/summary.json", "w"), indent=1)
print("\nsummary saved to test-images/summary.json")
