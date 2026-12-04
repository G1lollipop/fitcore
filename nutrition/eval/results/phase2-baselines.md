# Phase 2 baselines on `phrases-dev` and `phrases-test` (2026-12-03)

Set: `phrases-v1` dev, 112 phrases (88 scored for kcal, 8 `unknown`, 16 unscored). The set hash is in
[`../sets/MANIFEST`](../sets/MANIFEST). Every reply is one call per phrase, cached in `eval/cache/`.

```bash
python -m eval.run --backend v1 --set dev
python -m eval.run --backend gemini --set dev          # gemini-3.5-flash-lite, prompt p1, temperature 0
python -m eval.grounded eval/results/predictions/gemini__gemini-3.5-flash-lite__dev.jsonl
python -m eval.score --set dev --pred eval/results/predictions/v1__qwen2.5-3b-nutrition-final__dev.jsonl \
    --pred eval/results/predictions/gemini__gemini-3.5-flash-lite__dev.jsonl
```

| Arm | System | kcal in range (n=88) | kcal MAE | median APE | `unknown` recall (n=8) | Latency median / p95 |
| --- | --- | --- | --- | --- | --- | --- |
| B0 | v1 (Qwen2.5-3B fine-tune, production Modal endpoint) | 48 = **54.5%** [44.2, 64.5] | 40.3 [30.8, 51.2] | 15.5% | 0/8 (can't answer it) | 5.7 s / 6.2 s (warm); one 36 s cold start |
| B1 | Gemini 3.5 Flash-Lite, direct read-out | 80 = **90.9%** [83.1, 95.3] | 11.2 [7.6, 15.3] | 1.5% | 8/8 | 2.1 s / 4.4 s |
| B1-g | Gemini 3.5 Flash-Lite, grounded read-out | 74 = 84.1% [75.0, 90.3] | 19.9 [13.9, 26.4] | 4.7% | 8/8 | same call |
| B2 | Qwen3.5-0.8B, untuned, few-shot | 22 = 25.0% [17.1, 35.0] | 76.6 | 35.9% | 8/8 | batch, see below |
| B2 | Qwen3.5-2B, untuned, few-shot | 37 = 42.0% [32.3, 52.5] | 57.3 | 23.1% | 8/8 | batch |
| B2 | **Qwen3.5-4B**, untuned, few-shot | 57 = **64.8%** [54.4, 73.9] | 33.3 [24.0, 43.8] | 12.8% | 8/8 | batch |
| B2 | **Gemma 4 E2B**, untuned, few-shot | 57 = **64.8%** [54.4, 73.9] | 39.7 [28.1, 54.2] | 12.2% | 8/8 | batch |
| B3 | Qwen3.5-0.8B / 2B / 4B, grounded | 29.5% / 45.5% / 59.1% | | | | |
| B3 | Gemma 4 E2B, grounded | 56.8% | | | | |

Brackets are 95% intervals: Wilson for rates, percentile bootstrap (10k, seed 20261203) for MAE.

**Paired differences (same 88 phrases):**

- B1 − B0: **+36.4 points [+25.0, +47.7]**; McNemar 34 vs 2 discordant, p = 1.9e-8.
- B1-g − B1: −6.8 points [−13.6, −1.1]; McNemar 1 vs 7, p = 0.07.
- Gemma 4 E2B − Qwen3.5-4B: **0.0 points [−10.2, +10.2]**; McNemar 12 vs 12. A tie, with different misses.
- Qwen3.5-4B − v1: +10.2 [−2.3, +23.9], p = 0.18. Gemma 4 E2B − v1: +10.2 [−3.4, +23.9], p = 0.19.
- Gemini − Qwen3.5-4B: +26.1 [+13.6, +38.6], p = 1.2e-4. Qwen3.5-4B − 2B: +22.7 [+9.1, +35.2].

B2/B3 ran with `python -m eval.run --backend vllm --model <alias> --set dev`: vLLM 0.34.0, greedy, thinking
off, the 4-example prompt `p1-fs4` ([`common/fewshot.py`](../../common/fewshot.py)), pinned revisions in
[`serve/bakeoff_modal.py`](../../serve/bakeoff_modal.py), one offline batch per model on one L4. Load
(download plus engine start) took 213-264 s; generating all 112 replies took 6.3 s (0.8B), 11.7 s (2B),
14.3 s (4B) and 8.8 s (Gemma 4 E2B). The four runs used about 20 L4-minutes in all.

## What the numbers say

- **v1 is the weak spot the plan assumed.** It is worst on brands (1/9), sizes (3/8), pieces (3/9) and
  fractions (3/7), and only 6/12 on bare counts. It can't say `unknown`, so all 8 meal-name phrases get a number.
  These are dev numbers; the test set is run once, at the Phase 2 gate.
- **Gemini 3.5 Flash-Lite is a strong bar.** Its 8 misses are mostly portion calls: a 28 g deli cheddar
  slice against USDA's 17 g, the old 6 oz tuna can, an 8 oz Chobani cup instead of 5.3 oz, 100 g of Caesar
  salad for "2 cups". Success criterion 2 ("not clearly worse than Gemini") is the hard one.
- **The grounded read-out did not help Gemini.** Some of its 14 misses are the model's grams, but several
  are the name matcher's (`eval/grounded.py`, word overlap): "Bagel, plain" matched bagel chips, "Taco Bell,
  Crunchy Taco" matched Taco Bell nachos, "Café latte, with whole milk" matched a non-dairy latte. Only 46 of
  109 item names matched a USDA description exactly. A fine-tuned model trained on exact FDC names should
  match far better, so grounded stays in the B3 comparison, but this result can't be read as "grounding
  is worse" yet.
- **Untuned open models already pass v1, but not clearly.** Qwen3.5-4B and Gemma 4 E2B each get 64.8%,
  10 points above v1, and the CI still includes 0. Size matters a lot below 4B: 0.8B gets 25%, 2B gets 42%.
  Gemma leads on brands (5/9) and sizes (7/8) but gets 0/4 dishes; Qwen3.5-4B leads on volumes.
- **Valid JSON is not free for the small models.** 0.8B returns valid JSON for 104/112, 2B for 109,
  4B for 111 and Gemma for 112, without constrained decoding.
- **Grounding helps only the weakest models.** It adds 3-4 points to 0.8B and 2B and costs 5-8 points
  for 4B and Gemma. With these models' free-form names, the matcher finds an exact FDC description for
  only 9-30 of about 110 items, so the result is mostly about name matching, not about grounding.

## `phrases-test`: the reference numbers (run once, 2026-12-03)

166 phrases: 138 scored for kcal, 11 `unknown`, 17 unscored. Run once, as the plan's Phase 2 gate asks, with
the same commands and `--set test`. Gemini had 3 phrases fail with HTTP 503 on the first pass and was re-run
for those 3 only; nothing else was re-run.

| Arm | System | kcal in range (n=138) | kcal MAE | median APE | `unknown` recall / precision | false `unknown` (n=155) |
| --- | --- | --- | --- | --- | --- | --- |
| B0 | v1 | 62 = **44.9%** [36.9, 53.3] | 58.2 [46.3, 71.0] | 25.9% | 0/11 / n/a | 0 |
| B1 | Gemini 3.5 Flash-Lite | 114 = **82.6%** [75.4, 88.0] | 27.1 [19.2, 36.0] | 4.0% | 11/11 / 11/11 | 0 |
| B2 | Qwen3.5-4B, untuned, few-shot | 73 = **52.9%** [44.6, 61.0] | 58.2 [45.4, 72.0] | 20.6% | 11/11 / 11/20 | 9 (5.8%) |
| B2 | Gemma 4 E2B, untuned, few-shot | 79 = **57.2%** [48.9, 65.2] | 58.2 [43.2, 76.4] | 15.9% | 11/11 / 11/12 | 1 (0.6%) |

Paired differences on the same 138 phrases:

- Gemini − v1: **+37.7 [+27.5, +47.1]**; McNemar 61 vs 9, p = 1.3e-10.
- Gemma 4 E2B − v1: **+12.3 [+1.4, +23.2]**, p = 0.036. Qwen3.5-4B − v1: +8.0 [−2.9, +18.1], p = 0.19.
- Gemma 4 E2B − Qwen3.5-4B: +4.3 [−7.2, +15.2], p = 0.53. Still a tie.
- Gemini − Gemma 4 E2B: +25.4 [+15.9, +34.8]. Gemini − Qwen3.5-4B: +29.7 [+19.6, +39.1].

What changes from dev:

- **Test is harder than dev for every arm** (Gemini 82.6% vs 90.9%, v1 44.9% vs 54.5%), so dev numbers
  overstate absolute accuracy. Comparisons should always be paired on the same set.
- **Gemma 4 E2B is the only untuned arm that clearly beats v1** (CI above 0), with no fine-tuning at all.
- **Qwen3.5-4B over-answers `unknown`.** It says `unknown` for 9 food phrases, all vague ones ("a bowl of
  ramen", "sushi", "protein shake"), probably copying the few-shot "dinner at my parents' place" example.
  Gemma does it once.
- **What v2 must reach** (success criteria 1 and 2): beat v1's 44.9% with a CI that excludes 0, and keep
  the lower end of (v2 − Gemini) above −10 points, which means roughly 78% or better on this set.

## Phase 2 gate (proposed)

- **Read-out: direct.** Revisit grounded after fine-tuning, when the model is trained to emit exact FDC names.
- **Base models: fine-tune both, Gemma 4 E2B first.** They tie on dev (0.0) and on test (+4.3 for Gemma,
  CI −7 to +15), which is the plan's condition for fine-tuning both. Gemma goes first: it is smaller to
  serve (2B effective), it is the only arm that beats v1 on test, and it rarely over-answers `unknown`.
  Qwen3.5-2B is the size fallback if latency needs it.
- **Done:** `phrases-test` reference numbers for B0, B1 and both tied untuned arms (above).
