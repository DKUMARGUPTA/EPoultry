# Benchmark COCO yolov8n vs yolov8x "bird" recall on the real broiler photos.
# Usage: /home/z/.venv/bin/python3 bench_models.py
import glob

import cv2
from ultralytics import YOLO

DEST = "/home/z/my-project/taulcam/engine-service/test-images"
paths = sorted(glob.glob(f"{DEST}/flock_0[0-6].jpg"))  # the 7 first photos

for weights in ["yolov8n.pt", "yolov8x.pt"]:
    model = YOLO(weights)
    total = 0
    print(f"\n=== {weights} (conf 0.20, class bird) ===")
    for p in paths:
        img = cv2.imread(p)
        h, w = img.shape[:2]
        if max(h, w) > 1280:
            s = 1280 / max(h, w)
            img = cv2.resize(img, (int(w * s), int(h * s)))
        res = model.predict(img, conf=0.20, classes=[14], verbose=False)
        n = sum(len(r.boxes) for r in res)
        total += n
        print(f"  {p.split('/')[-1]}: {n} birds")
    print(f"  TOTAL: {total} over {len(paths)} photos")
