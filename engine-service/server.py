# ---------------------------------------------------------------------------
# EPoultry External AI Engine — YOLO poultry detection microservice
#
# Drop-in engine for the TaulCam/EPoultry platform. Implements the exact
# contract the app expects (see taulcam/lib/engine.js -> runExternal):
#
#   POST /analyze
#   Body : { image: <base64>, mimeType: "image/jpeg",
#            params: { breed, age, expectedKg } }
#   Resp : { engine, count, birds: [{ bbox: [x1,y1,x2,y2], confidence,
#                                     weight_kg }] }
#
# Model resolution order (override with MODEL_PATH env var):
#   1. ./best.pt        — chicken-specific YOLOv11s (HF: IceKhoffi/chicken-
#                         object-detection-yolov11s, CC-BY-4.0)
#   2. yolov8n.pt       — auto-downloaded COCO model; uses the "bird" class
#
# Weight estimation: detected box area -> relative size -> weight via the
# area^1.5 scaling anchored at params.expectedKg (same physics heuristic as
# the built-in engine, but on real neural detections).
#
# Run:  uvicorn server:app --host 127.0.0.1 --port 8001
# Test: curl 127.0.0.1:8001/health
# ---------------------------------------------------------------------------
import base64
import os
import time

import numpy as np
from fastapi import FastAPI, HTTPException
from pydantic import BaseModel, Field

os.environ.setdefault("YOLO_VERBOSE", "False")
from ultralytics import YOLO  # noqa: E402

MODEL_PATH = os.environ.get("MODEL_PATH", "best.pt")
COCO_FALLBACK = os.environ.get("COCO_FALLBACK", "yolov8x.pt")
# Class ids: chicken model trains a single "chicken" class (id 0).
# COCO yolov8n "bird" class id = 14.
CONF_THRESHOLD = float(os.environ.get("CONF_THRESHOLD", "0.25"))
MAX_IMAGE_SIDE = int(os.environ.get("MAX_IMAGE_SIDE", "1280"))

app = FastAPI(title="EPoultry AI Engine", version="1.0")
_model = None
_model_source = None


def load_model():
    global _model, _model_source
    if _model is not None:
        return _model, _model_source
    if os.path.exists(MODEL_PATH):
        _model = YOLO(MODEL_PATH)
        _model_source = os.path.basename(MODEL_PATH)
    else:
        _model = YOLO(COCO_FALLBACK)  # auto-downloads from GitHub releases
        _model_source = COCO_FALLBACK
    return _model, _model_source


class AnalyzeRequest(BaseModel):
    image: str = Field(..., description="base64-encoded image")
    mimeType: str = "image/jpeg"
    params: dict = {}


class BirdOut(BaseModel):
    bbox: list
    confidence: float
    weight_kg: float


class AnalyzeResponse(BaseModel):
    engine: str
    count: int
    birds: list
    took_ms: int


def median(values):
    if not values:
        return 0.0
    s = sorted(values)
    n = len(s)
    mid = n // 2
    return float(s[mid]) if n % 2 else (s[mid - 1] + s[mid]) / 2.0


@app.get("/health")
def health():
    try:
        model, source = load_model()
        names = getattr(model, "names", {})
        return {"status": "ok", "model": source, "classes": names}
    except Exception as e:  # pragma: no cover
        raise HTTPException(status_code=500, detail=str(e))


@app.post("/analyze", response_model=AnalyzeResponse)
def analyze(req: AnalyzeRequest):
    t0 = time.time()
    try:
        buf = base64.b64decode(req.image)
        arr = np.frombuffer(buf, dtype=np.uint8)
        import cv2

        img = cv2.imdecode(arr, cv2.IMREAD_COLOR)
        if img is None:
            raise ValueError("could not decode image")
        h, w = img.shape[:2]
        if max(h, w) > MAX_IMAGE_SIDE:
            scale = MAX_IMAGE_SIDE / max(h, w)
            img = cv2.resize(img, (int(w * scale), int(h * scale)))
    except Exception as e:
        raise HTTPException(status_code=400, detail=f"bad image: {e}")

    model, source = load_model()
    expected = float(req.params.get("expectedKg") or 1.25)

    # Chicken-specific model: single class 0. COCO fallback: bird = 14.
    class_filter = 0 if source.endswith("best.pt") else 14
    results = model.predict(img, conf=CONF_THRESHOLD, verbose=False)
    boxes = []
    for r in results:
        for b in r.boxes:
            cls = int(b.cls.item())
            if class_filter == 0 and cls != 0:
                continue
            if class_filter == 14 and cls != 14:
                continue
            x1, y1, x2, y2 = [float(v) for v in b.xyxy[0].tolist()]
            boxes.append({
                "bbox": [round(x1, 1), round(y1, 1), round(x2, 1), round(y2, 1)],
                "confidence": round(float(b.conf.item()), 3),
                "area": abs(x2 - x1) * abs(y2 - y1),
            })

    areas = [b["area"] for b in boxes]
    med = median(areas) or 1.0
    birds = []
    for b in sorted(boxes, key=lambda x: -x["area"]):
        rel = (b["area"] / med) ** 1.5
        weight = expected * max(0.45, min(1.9, rel))
        birds.append({
            "bbox": b["bbox"],
            "confidence": b["confidence"],
            "weight_kg": round(weight, 2),
        })

    return AnalyzeResponse(
        engine=f"yolo:{source}",
        count=len(birds),
        birds=birds,
        took_ms=int((time.time() - t0) * 1000),
    )
