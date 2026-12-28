# CV fixtures — real farm photos for the CV pipeline

## owner-shed-before-20261228.jpg + owner-shed-20261228.jpg

A/B pair of the owner's phone runs on the SAME real broiler-shed photo,
captured 2026-12-28 (before = 11:01 IST, after = 12:27 IST).

- **Before** (`owner-shed-before-20261228.jpg`): single full-frame pass,
  confidence 0.25 — **1 bird detected**, model 597 ms, total 617 ms.
- **After** (`owner-shed-20261228.jpg`): dense-flock (SAHI-lite) mode,
  confidence 0.10 — **7 birds detected**, 10 passes, 6302 ms model time
  on a phone (WASM).

**What the pair proves:** the dense-flock fix works on-device (1 → 7 on the
same photo).

**What it exposes (drove CV-0.1, shipped 2026-12-28):** COCO class confusion.
White broilers are detected but labelled as livestock-adjacent classes —
visible in the after-run debug chips: `sheep ×13, dog ×2, bear ×2, horse ×1,
teddy bear ×1` vs `bird ×7`. CV-0.1's **farm mode** (poultry candidate union
`[bird, dog, horse, sheep, cow, bear, teddy bear]` + cross-class NMS so one
animal is never counted twice) counts these lookalikes as approximate poultry
candidates — clearly labelled "≈ poultry candidates · farm mode". The real fix
remains CV-1 fine-tuning on farm-condition photos (`docs/erp-roadmap.md` §6).

**Where the demo lives now:** `public/cv0-bird-count-demo.html` in this repo
(= `https://epoultry-ashen.vercel.app/cv0-bird-count-demo.html` once deployed).
Unit tests: sandbox `scripts/cv0-tests/unit-tests.js` (13) +
`unit-tests-farm.js` (9); real-ONNX e2e `e2e-test.js` (no regression).
