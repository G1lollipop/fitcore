# Model card: FitCore nutrition model

**Runtime status (December 2026):** Quick Log runs on Gemini and calls none of these models. Its last resort is an untuned Gemma 4 26B on Google's API.
The fine-tuned v1 weights are public on Hugging Face, in
[`G1lollipop/qwen2.5-3b-nutrition-final`](https://huggingface.co/G1lollipop/qwen2.5-3b-nutrition-final),
under the Qwen Research License (research and evaluation only, no commercial use). That page said
Apache 2.0 until December 26, 2026, by mistake. Modal is not needed for Quick Log.

## v2 candidate P6: untuned Gemma 4 E4B pipeline (R6.5: criteria met, **no longer used by Quick Log**)

No fine-tuned weights: `google/gemma-4-E4B-it` (revision 4ecc2ba6) parses the phrase and picks a
USDA entry and portion from 8 retrieved candidates with few-shot prompts (r2-p2); code computes grams
and macros (pipeline r6.4); a phrase with an unresolved food takes Gemini 3.5 Flash-Lite's estimate.
Served by vLLM 0.34.0 on an L40S (its bf16 weights don't leave an L4 room). It was connected to Quick
Log from December 13 to 21, 2026, when Quick Log moved to Gemini alone to avoid cold starts.

On the sealed `phrases-v2` (156 scored): 87.2% kcal in range [81.0, 91.5] against v1's 39.1% and
Gemini direct's 78.8%; 38 of 40 foods scale with the count. Its lead over Gemini comes from phrases
where it picks the reference's own USDA entry; on the R6 dev set it trailed Gemini direct by 3.6
points. Details and limits: [`eval/results/r6-5-test.md`](eval/results/r6-5-test.md).

Known limitations: brand items (12/17, against Gemini's 15/17), "none" for some branded snacks (Oreo
in quantity-v2), a different portion for counts than for one of some foods (glazed donut), and two
food phrases called "unknown" out of 162.

## Earlier v2 candidate: `gemma4-e2b-sel-v2-full-1` (R5, evaluated, **not shipped**)

Plan: [`docs/archive/nutrition-model-v2-plan.md`](../docs/archive/nutrition-model-v2-plan.md). Test result:
[`eval/results/r5-test.md`](eval/results/r5-test.md).

### What it is

A selector, not a nutrition model. It never outputs calories or macros.

| Stage | Component |
| --- | --- |
| Parse | Untuned Gemma 4 E2B, few-shot prompt `r2-p2`: phrase → food mentions with quantity and unit |
| Retrieve | Hybrid BM25 + bge-small over a USDA FoodData Central catalog (r3), top 8 |
| Select | **This model:** LoRA (r 16, α 32) on `google/gemma-4-E2B-it` @ `4adf157`, picks one candidate and a portion, or answers "none" |
| Compute | Code: grams from the USDA portion table or household defaults, macros = grams × per-gram USDA values |
| Fallback | A phrase with any unresolved food takes Gemini 3.5 Flash-Lite's estimate |

- **Training data:** selector-v2, 4,091 synthetic examples built from USDA descriptions and a code
  labelling policy, rebalanced to 35% rank-1 answers and 16% "none"
  ([`r3-selector-data.md`](eval/results/r3-selector-data.md), `data/rebalance_selector.py`).
- **Training:** one epoch, lr 2e-4, batch 16 effective, max length 1,536, on one Modal L4, about $1.0.
  Config: [`train/configs/gemma4-e2b-sel-v2-full-1.yaml`](train/configs/gemma4-e2b-sel-v2-full-1.yaml).
- **License:** Gemma 4 is Apache 2.0; USDA data is CC0.

### How it did (`phrases-test`, n = 138, pre-registered)

| | kcal in range |
| --- | --- |
| With fallback (the candidate) | 78.3% [70.7, 84.3] |
| Alone | 63.0% |
| Alone, mentions unlike its training data | 55.4% |
| v1 | 44.9% |
| Gemini 3.5 Flash-Lite direct | 82.6% |

Criteria 2 (not clearly worse than Gemini) and 3 (counts scale for ≥ 90% of foods) are not met,
so it did not replace v1.

### Known limitations

- **Synthetic-to-real gap.** Training mentions are cut from USDA descriptions, so it matches words
  literally ("black coffee" → black tea) and is weakest on everyday phrasing.
- **Inconsistent choice across counts.** "an egg" and "two eggs" can get different USDA entries.
- **Abstention.** It answers "none" for some common foods (mandarin, string cheese), which the
  fallback then covers.
- **Pipeline bugs, not model errors:** the plural unit "grams" isn't read as a weight, and Foundation
  entries without portions give no weight.

## v1 (fine-tuned Qwen2.5-3B; in production from July 2026, no longer called)

What could be recovered on December 3, 2026, read-only, from the Modal workspace. Its training
notebook is lost, so everything below comes from deployed artifacts, not from training records.

### Where it lives

| Item | Value |
| --- | --- |
| Modal app | `fitcore-nutrition-api` (`ap-PGp02RKPDnkKlT57qcOmL8`), deployed 2026-07-11, scaled to zero |
| Modal volume | `nutrition-model-volume`, created 2026-07-11 |
| Weights | A Hugging Face cache of `G1lollipop/qwen2.5-3b-nutrition-final`, snapshot `9629a880aa8021ca8d373ac3b65e4267efba1acc`. The Hub repo is public (see the runtime status above). |
| Modal secret | `huggingface-secret`, presumably used to pull the weights |

### What the artifacts show

- **Merged weights, not an adapter.** One `model.safetensors` (6.17 GB, bf16), plus config,
  tokenizer, chat template and generation config. No `adapter_config.json` and no
  `trainer_state.json`, so LoRA rank, target modules, steps and the loss curve are not recoverable.
- **Base model: Qwen2.5-3B (Instruct).** `Qwen2ForCausalLM`, 36 layers, hidden size 2048, 16 attention
  heads and 2 KV heads, tied embeddings. The chat template is Qwen2.5's stock template, with its
  default system prompt ("You are Qwen, created by Alibaba Cloud…").
- **Exported with transformers 5.13.0.**
- **Sampling is on by default.** `generation_config.json` sets `do_sample: true`, temperature 0.7,
  top-p 0.8, top-k 20 and repetition penalty 1.05. Unless the serving code overrides these (it isn't
  recoverable), v1's answers are sampled, so the same phrase can get different numbers on different
  calls. v2 uses greedy decoding.
- **License.** Qwen2.5-3B is released under the Qwen Research License, not Apache 2.0. That is
  another reason v2 starts from an Apache-licensed base.

### Unknown

- The training data. Its four outputs (calories, protein, carbs, fat) match NutriBench's labels, but
  that is unconfirmed. If it was NutriBench, v1's NutriBench results are contaminated and are marked so.
- The serving code: prompt, decoding settings, GPU type and idle timeout.

### Measured behavior

From [`docs/quick-log-eval.md`](../docs/quick-log-eval.md) (live, November 2026):

- 6 of 14 scored foods in range, against Gemini's 14 of 14.
- "one egg", "two eggs", "2 eggs" and "three eggs" all return 71.5 kcal.
- Warm calls take 5.9–7.4 s; cold calls take 20–60 s or more.
