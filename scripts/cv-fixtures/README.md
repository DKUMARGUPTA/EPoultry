# CV fixtures — real farm photos for the CV pipeline

## owner-shed-20261228.jpg

Owner's phone screenshot of the fixed CV-0 demo (dense-flock mode) run on a real
broiler-shed photo. Captured 2026-12-28.

**What it proves:** the SAHI-lite dense-flock fix works on-device — **7 birds detected
(vs 1 before the fix)**, 10 passes, 6302 ms model time on a phone (WASM).

**What it exposes (next pipeline work — CV-0.1):** COCO class confusion. White broilers
are detected but labelled as livestock-adjacent classes — visible in the debug chips:
`sheep ×13, dog ×2, bear ×2, horse ×1, teddy bear ×1` vs `bird ×7`. Candidate interim
fix: "poultry candidate union" — in farm mode, count bird + livestock-adjacent classes
as poultry candidates, clearly labelled as approximate. The real fix remains CV-1
fine-tuning on farm-condition photos (`docs/erp-roadmap.md` §6).
