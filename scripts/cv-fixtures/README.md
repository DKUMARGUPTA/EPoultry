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
`unit-tests-farm.js` (12); real-ONNX e2e `e2e-test.js` (no regression).

## owner-shed-cv01-20261228.jpg

Owner's first field test of **CV-0.1 farm mode** (same demo, new shed photo),
captured 2026-12-28 15:51. Dense flock + farm mode + debug, confidence 0.10:
**14 ≈ poultry candidates** — bird ×8 + dog ×3 + sheep ×2 + bear ×1 (exactly the
union set) — 10 passes, 6075 ms, 40 objects total.

**What it proves:** farm mode works in the field — lookalikes recovered
(+6 over strict bird-only 8) with zero double counting (cross-class NMS held).

**What it exposes (drove CV-0.1.1, shipped same day):** sheds also produce
household-object labels — `bottle ×4, bowl ×4, apple ×3, vase ×3, cup ×2,
donut ×2` (red drinker line, feeder pans, round white birds pecking) plus
absurd hallucinations (`dining table ×2, person/truck/boat/fire hydrant/pizza/
chair ×1`). These are a MIX of real equipment and mislabelled birds, so the
union must NOT absorb them (every waterer would become a "bird"). CV-0.1.1
surfaces them honestly: `+18 ambiguous not counted (bottle, bowl, apple, vase,
cup, donut — shed equipment or mislabelled birds; the CV-1 fine-tune resolves
this)` — shown under the count in farm mode only. True count for this photo
lies between 14 and 32; only CV-1 labels can tighten it.
