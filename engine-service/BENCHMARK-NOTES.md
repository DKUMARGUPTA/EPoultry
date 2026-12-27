# Engine model-selection benchmark — protocol notes

Provenance: protocol/methodology adopted from the ChickenVerse CV benchmark
(Computers and Electronics in Agriculture, 2027 — CC BY-NC-SA 4.0). Methodology
and metric definitions only; no code, figures or dataset content from that
repository is reproduced. Filling this table is a prerequisite before any new
`best.pt` is promoted into `engine-service`.

## Why per-flock (LOFO-style) evaluation

A pooled average across farms hides single-farm blind spots. Evaluate with a
leave-one-flock-out (LOFO) discipline: train/validate on N−1 flock profiles,
report the held-out flock separately, and publish per-flock rows — never only
the pooled mean. The JS-side analogue is `scripts/test-engine-lofo.mjs`
(per-profile guardrails for the builtin heuristic).

## Detection model trade-off table (fill before promoting a model)

| Candidate | Backbone | Params (M) | mAP50–95 (box) | mAP50 (mask) | FPS (T4) | Train h | Held-out flock worst row | Verdict |
| --------- | -------- | ---------- | --------------- | ------------- | -------- | ------- | ------------------------ | ------- |
| (fill)    |          |            |                 |               |          |         |                          |         |

Selection rules:
1. Held-out worst row dominates the pooled mean — a model that fails one house
   profile is not promotable regardless of its average.
2. Prefer instance segmentation (mask) over bare bbox when feasible: masks
   reduce occlusion and feeder-line contamination error in the area→weight
   regression (published mask mAP50 ≈ 0.93 is attainable on broiler flocks).
3. Any candidate must reproduce the CV baseline regression
   (`npm test` → 34/34 birds, ~1.24 kg) before promotion.
4. Record train-time and FPS so retraining cadence stays affordable.

## Resumable training + smoke flag (port pattern)

Long benchmark runs must be resumable from checkpoints and expose a
`smoke_test=True` fast path (tiny subset, minutes not hours) used by CI to
verify the training pipeline plumbing without full cost.
