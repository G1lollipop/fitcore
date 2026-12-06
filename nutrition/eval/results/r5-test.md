# R5: `phrases-test`, run once (2026-12-05)

Pre-registered in [r5-preregistration.md](r5-preregistration.md) before any R5 test prediction.
**P** is the pipeline the criteria are judged on:
- untuned Gemma 4 E2B parses;
- the hybrid retriever finds candidates;
- the `gemma4-e2b-sel-v2-full-1` LoRA selects;
- code computes grams and macros;
- a phrase with an unresolved food takes Gemini 3.5 Flash-Lite's own estimate, as Quick Log does.

```bash
python -m eval.pipeline_run --arm vllm:run:gemma4-e2b-sel-v2-full-1 --parse-arm vllm:gemma-4-e2b --zero-shot --set test
python -m eval.pipeline_run --arm vllm:run:gemma4-e2b-sel-v2-full-1 --parse-arm vllm:gemma-4-e2b --zero-shot --set quantity
python -m eval.pipeline_run --arm vllm:qwen3.5-4b --set test      # and the other descriptive arms
python -m eval.r5_report
```

All runs completed with no failed calls. Nothing was changed after the test results were seen.

## The criteria

| # | Criterion | Result | |
| --- | --- | --- | --- |
| 1 | Better than v1: the CI of (P − v1) excludes 0 | **+33.3 points [+23.2, +42.8]**. P won 54 rows and v1 won 8, n = 138, McNemar p < 0.0001 | **Met** |
| 2 | Not clearly worse than Gemini: the CI's lower end is above −10 | −4.3 points [**−11.6**, +2.9]. P won 11 and Gemini won 17, p = 0.34 | **Not met**, by 1.6 points at the CI's lower end |
| 3 | Counts scale for ≥ 90% of foods (`quantity-v1`, P standalone) | 31 of 40 = 77.5% | **Not met** |

**By the plan's rule ("if v2 misses 1 or 3 it doesn't ship"), this candidate does not ship.**

## Pre-registered secondary: did the R4 fine-tuning help?

P against Qwen3.5-4B untuned few-shot, with the same fallback: **+4.3 points [−2.9, +11.6]**. P won 17
rows and Qwen won 11, McNemar p = 0.34. **Not significant.** On test, the fine-tuned selector is not
shown to beat an untuned 4B model with the same pipeline and fallback.

## All arms (descriptive, n = 138 scored phrases)

| Arm | In range [95% CI] | MAE | MdAPE |
| --- | --- | --- | --- |
| v1 (production today) | 62 = 44.9% [36.9, 53.3] | 58.2 | 25.9% |
| rules, no model | 74 = 53.6% [45.3, 61.7] | 113.8 | 11.1% |
| P standalone (fine-tuned selector, no fallback) | 87 = 63.0% [54.7, 70.6] | 68.3 | 5.9% |
| Gemma 4 E2B few-shot pipeline | 88 = 63.8% [55.5, 71.3] | 63.8 | 8.3% |
| full v3 selector | 89 = 64.5% [56.2, 72.0] | 80.6 | 8.6% |
| Gemma 4 E2B few-shot + fallback | 91 = 65.9% [57.7, 73.3] | 62.8 | 8.3% |
| Qwen3.5-4B few-shot pipeline | 93 = 67.4% [59.2, 74.6] | 390.2* | 3.5% |
| full v3 selector + fallback | 98 = 71.0% [63.0, 77.9] | 76.0 | 8.1% |
| Qwen3.5-4B few-shot + fallback | 102 = 73.9% [66.0, 80.5] | 366.0* | 4.0% |
| **P (pre-registered)** | **108 = 78.3% [70.7, 84.3]** | 58.6 | 5.2% |
| Gemini as the selector (same pipeline, Gemini parses and picks) | 110 = 79.7% [72.2, 85.6] | 55.2 | 0.7% |
| Gemini 3.5 Flash-Lite direct | 114 = 82.6% [75.4, 88.0] | 27.1 | 4.0% |
| Gemini as the selector + fallback | 116 = 84.1% [77.0, 89.2] | 53.8 | 0.9% |

Gemini-as-selector notes:
- The first run hit 14 transient 503 errors. It was re-run with the same command, as
  pre-registered, and every call then completed.
- **Against Gemini direct:** +1.4 points with fallback (p = 0.86) and −2.9 points alone (p = 0.62).
  Neither is significant. Grounding Gemini in USDA rows costs no accuracy, and every number then
  traces to a USDA row.
- **Against P:** +5.8 points with fallback (p = 0.13) and +1.4 points alone (p = 0.85).

\* Qwen's MAE comes from one row: `g_rice_200` is off by 40,506 kcal.

**What P's score is made of:**
- It handed 25 of 138 scored phrases (18%) to Gemini, and 21 of those are in range.
- On its own answers, it is in range 87 of 113 times (77%).
- **Without the fallback, P (63.0%) is no better than the untuned pipelines (64–67%).** The fallback,
  plus the choice of which rows to hand over, is the main reason P tops the open-model arms.

**Dev and test:**
- On dev, P was 86.4%; on test it is 78.3%.
- The −8 points is the dev optimism expected after choosing among many variants on 88 rows.
- The order of the arms did hold. P is the best open-model arm, as on dev; Gemini direct is the best
  overall.

## Seen and unseen mentions

A mention is "seen" when its content words match a mention in selector-v2's training data.

| Phrases | P | P standalone | Qwen + fallback |
| --- | --- | --- | --- |
| seen (73) | 74.0% | 69.9% | 75.3% |
| unseen (65) | 83.1% | 55.4% | 72.3% |

- On unseen mentions, P standalone drops to 55%. **The fine-tuned selector is weaker on foods
  phrased outside its training data,** the same synthetic-to-real gap R4 found on dev.
- P with fallback is higher on unseen mentions because it abstains more there, and Gemini covers
  those rows.

## Per category (in range: P, P standalone, Qwen + fallback)

| Category | P | P alone | Qwen + fb |
| --- | --- | --- | --- |
| brand (13) | 9 | 4 | 6 |
| count (18) | 13 | 13 | 15 |
| dish (8) | 8 | 7 | 5 |
| drink (8) | 5 | 5 | 6 |
| fraction (10) | 6 | 5 | 6 |
| piece (18) | 12 | 11 | 12 |
| size (12) | 9 | 7 | 10 |
| supplement (1) | 1 | 0 | 1 |
| volume (23) | 20 | 16 | 21 |
| weight (22) | 20 | 17 | 16 |
| zero (5) | 5 | 2 | 4 |

"Unknown" handling: P is 11 of 11 on recall and precision, with no false unknowns among 155
answerable phrases.

## Criterion 3: why counts don't always scale

The arithmetic always scales: when the same USDA entry and portion are chosen, the ratio is exactly
1.00. The 9 failing foods fail for three other reasons.

| Reason | Foods |
| --- | --- |
| **The selector answers "none" for the 1-unit or ½ phrase** (6 foods). In production these would fall back to Gemini; criterion 3 was pre-registered on P standalone. | mandarin orange, string cheese stick, cooked spaghetti, whey protein scoop, beef meatball, and ½ cup of 2% milk |
| **A different entry for singular and plural** (2 foods) | "an egg" → "Egg, whole, cooked" (50 g, 88 kcal); "two eggs" → "Egg, whole, raw" (ratio 0.81). "Half an apple" → "Apples, raw, without skin" (ratio 0.63). |
| **The chosen entry has no portions** (1 food) | "large egg" → Foundation "Eggs, Grade A, Large", which has no portion list, so no weight. The R4 pilot already showed this. |

Of the 34 foods with all five estimates present, 31 scale (91%). That is a descriptive number, not
the pre-registered criterion. v1's egg bug (counts not multiplying) is gone by construction.
Criterion 3 now fails on **consistency of choice** (the same food picked for 1 and n) and on
abstention.

## What R5 shows

- **The retrieve-select-compute design beats v1 by a wide margin:** +33 points, with CI
  [+23, +43]. Every number traces to a USDA row and a gram weight.
- **The v2 candidate does not ship by the plan's own rules.** It misses criterion 3 (77.5% against
  90%), and it narrowly misses criterion 2: the CI's lower end is −11.6 against −10.
- **The LoRA selector did not measurably beat an untuned 4B model** (p = 0.34). Alone, it is below
  the untuned pipelines, and weakest on unseen phrasing.
- **The largest single gain is architectural.** A selector that can say "none", plus Quick Log's
  existing Gemini estimate, does better than either an open model alone or the fine-tuning.

**Known issues** (found after the results were seen, not fixed for this report):
- the plural/singular inconsistency;
- the Foundation entries that have no portions;
- Qwen's runaway gram estimate on `g_rice_200`. Qwen parsed the unit as "grams" (plural), the
  compute step didn't read it as a weight, and it took 200 × "1 cup". It is a unit-normalization
  bug, not a model error. It also costs Qwen this row.

**Cost:** about $0.35 of Modal for six vLLM batches. Gemini calls are free.
