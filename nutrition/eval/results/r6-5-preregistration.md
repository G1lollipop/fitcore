# R6.5 pre-registration (written 2026-12-10, before any prediction on `phrases-v2` or `quantity-v2`)

R6.5 runs the sealed R6 sets once: `phrases-v2` (174 phrases, `eval/sets/v2/phrases-test.jsonl`)
and `quantity-v2` (40 foods × 5 quantities, `eval/sets/quantity/quantity-v2.jsonl`), both frozen in
`eval/sets/MANIFEST` on 2026-12-10 (commit 07a1d48). No prediction on either set exists before this
note; R6.0–R6.4 used only the R6 dev set (`phrases-test` v1).

## The one candidate the criteria are judged on

**P6 = untuned Gemma 4 E4B as parser and few-shot selector, with Quick Log's Gemini fallback.**
- **Parse and select:** `google/gemma-4-E4B-it` (revision 4ecc2ba6), untuned, prompts r2-p2
  (few-shot), vLLM 0.34.0 greedy on an L40S (`serve/bakeoff_modal.py`).
- **Retrieve:** hybrid BM25 + bge-small, top 8, catalog r3.
- **Compute:** in code, pipeline `r6.4` (R6.0 fixes plus standard drink servings).
- **Fallback:** a phrase with any unresolved food takes Gemini 3.5 Flash-Lite's own estimate on
  the same set (`gemini__gemini-3.5-flash-lite__v2-test.jsonl`), as Quick Log does in production.

```bash
python -m eval.run --backend gemini --model gemini-3.5-flash-lite --set v2-test   # fallback + criterion 2
python -m eval.run --backend v1 --set v2-test                                     # criterion 1
python -m eval.pipeline_run --arm vllm:gemma-4-e4b --set v2-test --tag r65
# P6 = pipeline-r65__vllm-gemma-4-e4b__v2-test__fallback.jsonl
python -m eval.pipeline_run --arm vllm:gemma-4-e4b --set quantity-v2 --tag r65
python -m eval.quantity_set score --version quantity-v2 \
    eval/results/predictions/pipeline-r65__vllm-gemma-4-e4b__quantity-v2.jsonl      # criterion 3
```

Why P6:
- R6.2 chose E4B as the best open selector on the R6 dev set (75.4% alone, 79.0% with fallback
  under pipeline r6.4).
- Two R6.4 LoRA pilots tied or trailed it on dev (75.4% and 72.5% alone), so no fine-tune is
  carried forward. The choice was made after seeing dev; that is why it is frozen here.

## Criteria (from the plan, unchanged from R5)

1. **Better than v1.** The 95% paired-bootstrap CI of (P6 − v1) in-range rate excludes 0
   (`eval.score.compare`).
2. **Not clearly worse than Gemini.** The lower end of the 95% CI of (P6 − Gemini 3.5 Flash-Lite
   direct) is above −10 points.
3. **Counts scale.** On `quantity-v2`, at least 90% of the 40 foods pass (every ½, 2, 3 and 4
   estimate within ±10% of n × the 1-unit estimate, `eval.quantity_set score`). Scored on **P6
   standalone**, without fallback; a missing estimate fails the food.

As in R5, P6's fallback rows are Gemini's own estimates; the fallback share is reported next to
criterion 2.

## One pre-registered secondary comparison

**P6 against R5's candidate selector under the same pipeline:** `gemma4-e2b-sel-v2-full-1`
(LoRA on Gemma 4 E2B, zero-shot, parse by untuned Gemma 4 E2B), pipeline r6.4, with the same
fallback. Paired McNemar, two-sided, α = 0.05. This tests whether R6 (size, R6.0 fixes) improved
on R5's model on fresh phrases. On the R6 dev set the corresponding gap alone was +10.9 points
(the pilot against R5's LoRA; R5's LoRA under pipeline r6.0 was not run on dev).

```bash
python -m eval.pipeline_run --arm vllm:run:gemma4-e2b-sel-v2-full-1 --parse-arm vllm:gemma-4-e2b \
    --zero-shot --set v2-test --tag r65
```

Everything else is descriptive and carries no claim: P6 alone, the R5 selector alone, the rules arm
(`--arm rules`), v1 and Gemini direct, per category; and Gemini as the selector only if the day's
free quota allows after the runs above.

## Reported splits

- **Per category**, as the plan requires.
- **Seen and unseen mention**, as in R5: a phrase is "seen" when every parsed mention's content-word
  set appears among selector-v2's training mentions (R5's LoRA training data), using each arm's own
  parse. For P6 this is descriptive only (it was never trained), but it shows whether R5's LoRA
  still drops on unseen phrasing.
- **Fallback share**, and in-range on P6's own answers versus on the fallback rows.

## What does not change after this note

The arms and their commands; prompts r2-p2; catalog r3; pipeline r6.4 (`PIPELINE_VERSION`); the
model revisions; the scorer (`eval/score.py`, `eval/quantity_set.py`); the frozen sets (MANIFEST
hashes); the thresholds; and the report script `eval/r65_report.py`, written with this note.

Infrastructure failures (quota, timeouts) are re-run with the same command; cached replies make that
identical. No bug found after the results are seen is fixed for this report; it is listed as a known
issue instead. v1 samples at temperature 0.7 and is run once per phrase, as in R5.
