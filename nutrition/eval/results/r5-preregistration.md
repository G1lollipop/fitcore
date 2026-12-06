# R5 pre-registration (written 2026-12-05, before any R5 prediction on `phrases-test`)

R5 runs `phrases-test` once (166 phrases, frozen in `eval/sets/MANIFEST`), plus the new `quantity`
set for criterion 3. Everything below is fixed before the first test prediction of a pipeline arm
is made. The only test predictions that existed before this note are the Phase 2 baselines
(v1, Gemini direct, untuned Gemma and Qwen answering directly), which were made in Phase 2.

## The one candidate the criteria are judged on

**P = the R4 abstaining selector with Quick Log's Gemini fallback.**
- **Parse:** untuned Gemma 4 E2B with the r2-p2 few-shot parse prompt.
- **Retrieve:** hybrid BM25 + bge-small, top 8, catalog r3.
- **Select:** `gemma4-e2b-sel-v2-full-1` (LoRA, selector-v2), zero-shot.
- **Compute:** in code, with household defaults.
- **Fallback:** a phrase with any unresolved food ("none", no weight or an unreadable reply) takes
  Gemini 3.5 Flash-Lite's own estimate, from `gemini__gemini-3.5-flash-lite__test.jsonl`. That is
  what Quick Log does in production.

```bash
python -m eval.pipeline_run --arm vllm:run:gemma4-e2b-sel-v2-full-1 --parse-arm vllm:gemma-4-e2b --zero-shot --set test
# P = pipeline__vllm-run-gemma4-e2b-sel-v2-full-1__zs__test__fallback.jsonl
```

Why P and not another arm:
- It had the best dev result with fallback: 86.4%, against 77–84% for the others.
- Fallback is how the model is used in the app.
- This choice was made after seeing dev (see `r4-selector-pilot.md`). That is why it's frozen here
  and tested once.

## Criteria (from the plan, unchanged)

1. **Better than v1.** The 95% paired-bootstrap CI of (P − v1) in-range rate excludes 0
   (`eval.score.compare`).
2. **Not clearly worse than Gemini.** The lower end of the 95% CI of (P − Gemini 3.5 Flash-Lite
   direct) is above −10 points.
3. **Counts scale.** On `quantity-v1`, at least 90% of the 40 foods pass. A food passes when every
   ½, 2, 3 and 4 estimate is within ±10% of n × its 1-unit estimate (`eval.quantity_set score`).
   This is scored on **P standalone**, without fallback, so it tests the pipeline itself; a missing
   estimate fails the food.

Note for criterion 2: P's fallback rows are Gemini's own estimates, so P is partly Gemini. The
fallback share is reported next to the result.

## One pre-registered secondary comparison

**P against the best untuned open-model pipeline with the same fallback:** Qwen3.5-4B, r2-p2
few-shot, `pipeline__vllm-qwen3.5-4b__test__fallback.jsonl`. Paired McNemar, two-sided, α = 0.05.
On dev this was +8.0 points, p = 0.12. This is the test of whether the R4 fine-tuning helped.

Everything else is descriptive and carries no claim:
- P standalone;
- untuned Gemma few-shot, alone and with fallback;
- Qwen alone;
- full v3 alone and with fallback;
- rules;
- Gemini as the selector, if the day's free quota allows;
- v1 and Gemini direct.

## Reported splits (always, for P and the Qwen comparison)

- **Per category,** as the plan requires.
- **Seen and unseen mention.** A phrase is "seen" when every food mention parsed from it has the same
  content-word set (`pipeline.preference.content_words`) as some mention in selector-v2's training
  data. Otherwise it is "unseen". The split uses the parse from P's own trace.
- **Fallback share:** the phrases P handed to Gemini, and in-range on P's own answers versus on the
  fallback rows.

## What does not change after this note

- The arms and their commands.
- The prompts (r2-p2) and the catalog (r3).
- The LoRA runs.
- The scorer (`eval/score.py`, `eval/pipeline_score.py`, `eval/quantity_set.py`).
- The `quantity-v1` set (sha256 in MANIFEST).
- The thresholds above.

If a run fails for infrastructure reasons, such as a quota or a timeout, it is re-run with the same
command; the cached replies make that identical. No bug found after the test results are seen is
fixed for this report. It is listed as a known issue instead.
