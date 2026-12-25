# Nutrition model v2: plan

> **Archived on December 24, 2026. The work is finished.** The research ran to R8. Its untuned Gemma 4 pipeline met the three criteria tested in R6.5 and served Quick Log from December 13 to 21, 2026. Then Quick Log moved to Gemini alone, to avoid cold starts. "Production", "v1 stays" and future steps below describe the day they were written. For the results, read the [nutrition README](../../nutrition/README.md) and the [model card](../../nutrition/MODEL_CARD.md).

Proposal, December 2, 2026; revised December 3 (Gemma 4 bake-off arm, cold start as the headline serving result, training seeds, standalone milestones, the "why not Gemini" case) and December 4 ([the model picks, code computes](#revision-december-4-the-model-picks-code-computes), after the first fine-tunes). Phases 0–2 are built and measured. Costs and latencies marked "estimate" are planning figures, to be replaced by measurements.

## Why a v2

The production nutrition model (Qwen2.5-3B + LoRA on Modal, app `fitcore-nutrition-api`) is the weakest part of Quick Log. From the [Quick Log evaluation](../quick-log-eval.md):

- It gets 6 of 14 scored foods in range; Gemini's own estimate for the same items gets 14 of 14.
- It ignores counts: "one egg", "two eggs" and "three eggs" all return 71.5 kcal.
- Warm calls take 5.9–7.4 s and cold calls 20–60 s or more. A second food in the same entry waits for the first.
- It invents numbers for phrases with nothing to estimate ("lunch" → 132 kcal).
- Its training notebook is lost and its training data isn't recorded, so it can't be reproduced or audited.

v2 replaces it with a model that is trained, evaluated and served entirely from code in this repo.

### Why not just use Gemini?

Gemini 3.5 Flash-Lite already returns an estimate inside the split call and got 14/14 in range. v2 has to earn its place on other grounds, and the write-up says which ones held:

- **Traceable numbers.** The grounded read-out ties every value to a USDA food and a gram weight. Quick Log can show both per item ("2 large eggs · 100 g · USDA: Egg, whole, raw") and let the user correct the grams instead of the calories. Corrections are stored as training data (see [Later](#later)).
- **No daily cap.** The free tier allows 500 Flash-Lite requests a day for the whole app; a self-hosted model has no per-day limit on nutrition.
- **Fixed cost and deterministic output** (greedy decoding, pinned weights), measured as $ per 1k requests.

If v2 can't match Gemini on quality, the write-up says so and production keeps Gemini's estimate. A well-measured negative result is still a result.

## Success criteria (fixed before any training)

| # | Criterion | Measured on |
| --- | --- | --- |
| 1 | Clearly better than v1: the 95% CI of the paired difference in in-range rate excludes 0 | `phrases-test` (frozen) |
| 2 | Not clearly worse than Gemini 3.5 Flash-Lite: the lower end of the 95% CI of (v2 − Gemini) is above −10 points | `phrases-test` |
| 3 | Counts scale: the estimate for n of a food is within ±10% of n × the estimate for one, for at least 90% of foods | `quantity` set |
| 4 | Warm p95 ≤ 1 s per food phrase (target); cold start measured and reported | Served endpoint, n ≥ 30 warm, n ≥ 10 cold |
| 5 | Spend stays within Modal Starter's free credits | Modal usage page |
| 6 | Every reported number reproduces from one command and a committed config | Repo |

If v2 misses 1 or 3 it doesn't ship; the write-up still records what was learned. Per-category results are always reported, so a regression in one category can't hide behind the average.

Non-goals for v2: replacing the Gemini split call, photo logging, languages other than English (see [Later](#later)).

## Revision, December 4: the model picks, code computes

This section replaces the [Task](#task-items-with-grams-not-bare-totals) decision and reshapes Phases 3–4. The success criteria, the frozen eval sets, the harness and the serving phase don't change.

### What the first fine-tunes showed

Details and commands are in [`nutrition/eval/results/phase4-first-runs.md`](../../nutrition/eval/results/phase4-first-runs.md).

- A full LoRA run of Gemma 4 E2B on 15,447 template examples (train-v0.2, 96 min on an L4) got **55.7%** kcal in range on `phrases-dev`. That's level with v1 (54.5%) and below the same model untuned with few-shot examples (64.8%).
- **Grams were not the problem.** Each model's own grams × the reference food's kcal per gram lands in range on 58 of 78 single-food phrases, for both the fine-tuned and the untuned model.
- **Per-gram nutrition was.** The fine-tune lost 14 phrases to wrong kcal per gram, against 8 untuned (vanilla ice cream at 2.5 kcal/g, Coca-Cola at 0.6). Three examples per food over 4.6k foods can't teach a nutrition table to a 2B model, and fine-tuning wears away what it knew.

So the model shouldn't hold the nutrition table at all. USDA already does.

### New task

Quick Log already splits an entry into food segments (Gemini) and calls the nutrition model once per segment. For each segment:

| Step | Who | Input → output |
| --- | --- | --- |
| 1 Parse | model | `"2 large eggs"` → `{"mention": "eggs", "qty": 2, "unit": "large"}`, or `status: "unknown"` |
| 2 Retrieve | code | mention → top 8 FDC candidates, each with its household portions (`1 large = 50 g`, `1 cup = 243 g`) |
| 3 Select | model | mention, qty, unit and the numbered candidates → `{"pick": 3, "portion": 2}`, or `{"pick": "none"}` |
| 4 Compute | code | grams = qty × the portion's grams (or a unit conversion: g, oz, fl oz, ml); macros = grams × the food's per-gram values |

- **All arithmetic and every nutrition fact come from code and USDA.** The model reads quantities and makes two choices from short numbered lists. Its outputs are a few tokens, so warm calls should get faster. That's to be measured in Phase 5.
- **Portion choice replaces gram guessing** when USDA lists the unit the user gave. When it doesn't ("a bowl", "a handful"), the model may pick `"portion": "grams"` and give a number. That's the only free estimate left, and it's logged separately.
- **`"pick": "none"`** when no candidate fits. Quick Log then keeps Gemini's estimate, as it already does on a miss.
- **Steps 1 and 3 can be one model** with two prompts. A merged single call (candidates retrieved from the raw segment) is an ablation, not the default.
- **The API is unchanged for the app**: `calories`, `protein`, `carbs`, `fat`, plus `items` that now carry `fdc_id` and `portion`. That makes the "traceable numbers" argument in [Why not just use Gemini?](#why-not-just-use-gemini) literally true: every number points to a USDA row and a gram weight.

### Measured before building (`phrases-dev`, 78 single-food phrases)

| Probe | Result |
| --- | --- |
| BM25 over all 13,653 FDC descriptions, query = raw phrase: reference food in top 10 | 42 / 78 |
| Same, query = Gemini's food name + phrase | 61 / 78 |
| Some food in the raw-phrase top 10 whose kcal/g × the reference grams lands in range (lenient) | 75 / 78 |
| Ceiling if the food is right: untuned Gemma's grams × reference kcal/g | 58 / 78 |

Retrieval is workable but not good enough yet. "10 cherry tomatoes" retrieves cherry pie, and "a large black coffee" retrieves black olives. It gets its own target and its own measurement (R1).

### Steps (replace Phases 3–4 from here on)

| Step | Work | Cost | Gate |
| --- | --- | --- | --- |
| R1 Retriever | Curated table (one entry per name: the work in `data/foods.py`); BM25 plus a small local embedding model on CPU (e.g. bge-small, no API cap); an alias list for the ~300 most-logged foods. A retrieval set: each dev phrase's acceptable foods, meaning the reference FDC ids plus foods within ±10% kcal/g that share the head noun, built by code and spot-checked. | $0 | acceptable food in top 8 for ≥ 90% of dev mentions |
| R2 Untuned pipeline | Parse + select with Gemma 4 E2B and Qwen3.5-4B, few-shot, through the vLLM batch path. Two non-LLM baselines: retriever top 1 + a rule-based quantity parser; and Gemini as the selector. | ~$0.2 | report per stage: parse exact, pick acceptable, portion right, end-to-end in range |
| R3 Selector data | From train-v0.2 specs: phrase, gold food and gold portion are known. Run the real retriever to get candidates; include the gold food at a random position; in ~10%, remove it, with the label `none`. The retriever's near-misses are hard negatives for free. | $0 | contamination check against eval phrases, as now |
| R4 LoRA selector | Only if R2 leaves a gap the data can close. Pilot 1k examples (~$0.15), then full (~$1.5); same scripts and configs. | ~$2 | beats the untuned pipeline on dev beyond its CI |
| R5 Test | `phrases-test` once, with the frozen criteria; also the quantity set (criterion 3), which this design should pass almost by construction. | ~$0.1 | criteria 1–3 |

Per-stage numbers are reported along with the end-to-end score, so a failure can be traced to retrieval, parsing, selection or portions. That error analysis is the interview story the first runs didn't have.

**R1 done (December 4), gate passed.** BM25 and `bge-small` embeddings run on CPU, fused by reciprocal rank, plus an alias list.
- An acceptable food is in the top 8 for **97 of 99** dev mentions (98.0%, CI 92.9–99.4).
- Without the alias list it's 94 of 99, the clean number, since some aliases were written while reading dev phrases.
- Latency is 7 ms per query.
- Both misses are ambiguous phrases ("toast", "greek yogurt").
- For R2: 8 of 97 retrieved foods need a unit synonym ("glass" vs "cup", "pieces" vs "piece") before portion choice.

Details are in [`nutrition/eval/results/r1-retrieval.md`](../../nutrition/eval/results/r1-retrieval.md).

**R2 done (December 4).** These are untuned pipelines scored on dev, kcal in range.

| Pipeline | Dev in range |
| --- | --- |
| Rules only, no model | 56.8% |
| Gemma 4 E2B | 69.3% |
| Qwen3.5-4B | 71.6% (beats v1 by 17 points, p = 0.02) |
| Gemini as the selector | 75.0% |

- **Gemini as the selector loses to Gemini answering directly (90.9%) and is only 3 points above Qwen.** So what's left is in the catalog and portions, not the selector model.
- **The main misses:**
  - FNDDS "NFS" entries carry added fat, and the prompt told the model to prefer them.
  - Near-duplicate entries differ by up to 17% in kcal/g.
  - USDA's "glass" and "bottle" sizes don't match what users mean.
- **Next is R2b, before any LoRA:** fix the catalog, portion order, household defaults and the prompt rule, then rerun Qwen-4B (~$0.10) and decide on R4 from that.

Details are in [`nutrition/eval/results/r2-pipeline.md`](../../nutrition/eval/results/r2-pipeline.md).

**R2b done (December 4).** R2b made these changes:
- dropped odd portions and kept size variants;
- read portion labels with inline sizes;
- ranked portions for the user's unit;
- fixed the glass-to-cup bug;
- added standard-drink and bottle defaults;
- changed the select prompt from "prefer NFS" to "prefer the plainest entry".

Dev in range, untuned:

| Pipeline | R2 | R2b |
| --- | --- | --- |
| Rules only | 56.8% | 64.8% |
| Gemma 4 E2B | 69.3% | 76.1% |
| Qwen3.5-4B | 71.6% | 75.0% (beats v1 by 20.5 points, p = 0.005) |
| Gemini as the selector | 75.0% | 83.0% |

- **Gemini as the selector now beats Qwen by 8 points (7 rows to 0, p = 0.016).** Almost all of that is food choice among retrieved candidates: given retrieval, Gemini picks an acceptable food 88% of the time, against 78% for Qwen. The small models still pick "NFS" entries.
- **That is a gap selector training can close, so R3–R4 go ahead.** The target is Gemini's pick rate, with selector data drawn from `data/foods.py`, not the eval phrases.
- **Not done: one preferred entry per food (FNDDS against SR Legacy near-duplicates).** It needs a curated table. Brand labels likewise need their own data.
- **Dev is now optimistic,** because the fixes were chosen from dev misses. R5's test set is the honest number.

Details are in [`nutrition/eval/results/r2b-catalog.md`](../../nutrition/eval/results/r2b-catalog.md).

**R3 done (December 4).** `data/make_selector.py` writes `selector-v1`: 9,906 train and 282 val zero-shot select examples, at $0 and with no model-written labels. There are three kinds:
- **5,277 specific:** a train-v0.2 spec, its gold food and its portion.
- **3,982 generic:** the same food named plainly ("tilapia"), labelled by `pipeline/preference.py`.
- **647 none.**

Details:
- **Why generic examples were added.** The plan's recipe alone wouldn't teach the R2b failure (choosing among many entries for a plain mention).
- **The policy** penalizes words the user didn't say most, then processing, added fat and "NFS". It prefers cooked forms for meat, fish, legumes and grains. As a standalone picker on dev it gets 68 of 99, against 67 for retriever top 1. Its development looked at dev, and that is recorded.
- **Label quality:** a spot check put about 4–5% of generic labels wrong and a similar share debatable.
- **Leakage:** held-out foods and near-duplicate eval phrases are excluded. About half the eval mentions (common foods) also occur in training, so R5 should split test results by seen and unseen mention.
- **R4 needs two changes:** a zero-shot option in `eval.pipeline_run`, and `sft_modal.py` accepting prompt/completion rows.

Details are in [`nutrition/eval/results/r3-selector-data.md`](../../nutrition/eval/results/r3-selector-data.md).

**R4 pilot (December 5): the gate is not passed.** Gemma 4 E2B with a LoRA trained on 1,000 selector-v1 examples gets 71.6% in range on dev, zero-shot.
- **Against the untuned model:** 69.3% for the same zero-shot prompt (p = 0.69) and 76.1% few-shot (p = 0.34). It is 17 points above v1 (p = 0.02).
- **It learned the format, "none", portion letters and "pick 1",** but not choosing a lower-ranked candidate. On selector val that stays at 24–41% before and after training.
- **The cause is the data mix:** 73% of selector-v1 answers are rank 1.
- **Proposed next step:** a rebalanced `selector-v2` with about 4.2k examples, about 35% of them rank 1, for about $1.1. The full run on v1 as planned would cost about $2.6 and repeat the mix.

**R4 pilot 2 (December 5): 1k examples of the rebalanced selector-v2.** The rebalance keeps every rank 2–8 and "none" answer from v1, and rank 1 is 35% of the total (4,091 examples).
- **Dev pipeline:** 76.1% zero-shot. That ties untuned few-shot (5 rows won, 5 lost, p = 1.0) and is +6.8 points over untuned zero-shot (p = 0.15). It is still under the gate.
- **MAE:** 29, against 47–50 for the other Gemma arms. This comes from portions and grams; the food pick did not improve.
- **On val, the position habit is gone for specific mentions:** rank 2–8 accuracy is 86%, up from 41%.
- **The generic plainest-entry preference is not learned from about 370 examples:** rank 2–8 accuracy is 35%, and rank 1 fell to 74%.
- **Next step, awaiting approval:** the full v2 run, with about 4× the generic examples, for about $1.1.

**R4 full run (December 5): all 4,091 selector-v2 examples, `gemma4-e2b-sel-v2-full-1`, 69 min, about $1.0.**
- **Val:** 87% overall. It learned the preference: generic rank 2–8 accuracy is 88%, up from 35%.
- **Dev pipeline, standalone: 65.9%, so the gate is failed** (p = 0.049 against few-shot Gemma). It says "none" for 21 of 108 foods, mostly wrongly ("tuna in water", "black coffee"). That is a gap between the synthetic training mentions and real phrasing, and val didn't show it.
- **With Quick Log's Gemini fallback: 86.4%.** That is the best open-model pipeline: against few-shot Gemma with fallback it is 10 rows won and 2 lost (p = 0.039), and it is 4.5 points under Gemini alone (p = 0.42). Its own answers are in range 87% of the time.
- **This framing was chosen after seeing dev,** so R5's test set must confirm it.
- **Next, the user decides:** R5 now with two pre-registered headlines (standalone and with fallback), or a selector-v3 to fix the "none" answers first, for about $1.1.
- R4 has cost about $2.0 in total.

**R4 full run 2 (December 5): selector-v3, `gemma4-e2b-sel-v3-full-1`, about $0.95.** v3 has strict "none" lists, 6.5% of the data.
- **"None" answers on dev:** 3 of 108 foods, down from 21.
- **Dev alone: 73.9%,** against 76.1% for few-shot Gemma (p = 0.79). **With fallback: 81.8%.**
- **The gate is not passed.** Its food choice (68% given retrieval) matches words literally ("black coffee" → black tea, "gatorade" → G2 low calorie), because training mentions are cut from USDA descriptions.

**R4 conclusion:** five runs, about $2.95.
- **Fine-tuning learns the synthetic task:** val rises from 66% to 87%.
- **No run beats untuned few-shot alone on dev.** Each failure traced to the synthetic data: the rank-1 mix, noisy "none" lists, mention phrasing.
- **The best dev result is full v2 as an abstaining selector with Quick Log's Gemini fallback: 86.4%.** That framing came after seeing dev, so it is a hypothesis for R5.
- Details are in [`r4-selector-pilot.md`](../../nutrition/eval/results/r4-selector-pilot.md).

**R5 done (December 5): `phrases-test` run once, pre-registered** ([`r5-preregistration.md`](../../nutrition/eval/results/r5-preregistration.md)). P is the abstaining selector (full v2) with Quick Log's Gemini fallback.

| # | Result | |
| --- | --- | --- |
| 1 | P − v1 = +33.3 points [+23.2, +42.8], 78.3% against 44.9% | Met |
| 2 | P − Gemini direct = −4.3 points [−11.6, +2.9] | Not met, the lower end misses −10 by 1.6 |
| 3 | Counts scale for 31 of 40 foods (77.5%, P standalone, new `quantity-v1` set) | Not met |

- **Under the plan's rule, this candidate does not ship.**
- **Pre-registered secondary:** P against untuned Qwen3.5-4B with the same fallback is +4.3 points (p = 0.34). The LoRA's benefit is not shown.
- **Without the fallback,** P is 63.0%, no better than the untuned pipelines (64–67%).
- **Gemini as the selector in the same pipeline** (descriptive): 79.7% alone, and 84.1% with fallback against 82.6% for Gemini direct (p = 0.86). USDA grounding costs Gemini no accuracy.
- **Criterion 3 fails on consistent choice,** not on arithmetic: "an egg" and "two eggs" get different entries, and some phrases get "none" answers.
- Details are in [`r5-test.md`](../../nutrition/eval/results/r5-test.md).


### What stays and what goes

- **Stays:** the eval sets, `eval/run.py` and `eval/score.py` (the end-to-end score is the headline, so B0–B2 stay comparable), `data/foods.py` and the spec generator (they become the selector's data), `train/sft_modal.py`, the vLLM batch path, Phases 5–7.
- **Goes:** training the model to emit macros (prompt `p1`, schema `v2.0` as a training target). It stays only as the "direct" baseline arm.
- **Phase 7 (RL)** gets simpler rewards: a correct pick, a correct portion and a correct parse are exact matches against generated labels.

## Revision, December 10: R6, a larger selector on realistic data

**Goal:** see whether a larger selector closes the gap to Gemini, without repeating R4's mistake of
reading in-distribution gains as real ones. Production keeps v1 until a candidate passes the
criteria on a fresh test set.

**Why size alone isn't the bet.** R5 traced most selector errors to the data, not to capacity:
- alone, the LoRA selector drops to 55% on mentions phrased unlike its training data;
- it matches words literally ("black coffee" → black tea);
- three misses are pipeline bugs, not model errors.

Size still matters at the margin. Untuned, Qwen3.5-4B beats Gemma 4 E2B (67.4% against 63.8%),
and Gemini as the selector reaches 79.7% alone, which is the ceiling a selector can aim for.
So R6 measures size untuned first, then fine-tunes the chosen size on better data.

### Steps

| Step | Work | Cost | Gate |
| --- | --- | --- | --- |
| R6.0 Fix the pipeline | Normalize unit plurals ("grams", "ounces"); pick one entry per food across counts (the same entry for "an egg" and "two eggs"); skip catalog entries without portions when a count is given. Regression tests for each. | $0 | tests pass; the R5 misses these caused are fixed |
| R6.1 New sets | Draft `phrases-v2` test (~160 phrases, new specs, same categories) and `quantity-v2` (new foods), owner spot-check, freeze in MANIFEST **before any R6 model run**. `phrases-test` (used once, in R5) becomes the R6 dev set; old `phrases-dev` is retired. | $0 | frozen |
| R6.2 Size ladder, untuned | Few-shot selector on R6 dev: Gemma 4 E2B and Qwen3.5-4B (have runs), **Gemma 4 E4B and Qwen3.5-9B** (new). Gemini as the selector is the reference. | ~$0.5 (9B on L40S) | pick the size to fine-tune by accuracy per dollar of serving |
| R6.3 Realistic mentions | Rewrite selector-v2's mentions the way people type ("2 scrambled eggs", "a starbucks latte"), with the 9B model in one Modal batch; keep the labels. Add a consistency rule to the labels (one entry per food across counts). | ~$0.5 | spot-check 50 rewrites |
| R6.4 Fine-tune | LoRA selector on the chosen size: a 1k pilot, then the full run. 4B fits an L4 in bf16 (~10 GB); 9B needs an L40S or QLoRA. | 4B ~$1.5–2; 9B ~$3–4 | beats its own untuned few-shot on R6 dev, alone |
| R6.5 Test once | Pre-register, then run `phrases-v2` and `quantity-v2` once with criteria 1–3 unchanged, the seen/unseen split, and one secondary test: the fine-tune against its own untuned size. | ~$0.3 | criteria 1–3 |

**Total:** about $3–7, inside one month of Modal's free credits. Each step over $2 is asked first.

**R6.0 done (December 10, $0).** In `pipeline/compute.py` and `eval/pipeline_run.py` (pipeline
version `r6.0`), with regression tests in `tests/test_pipeline.py`:
- every unit spelling the parser returns ("grams", "ounces", "Tablespoons", "fluid ounces")
  normalizes, so "200 grams" is a weight: R5's Qwen row `g_rice_200` recomputes from 40,764 kcal to 258;
- retrieval and selection see a canonical mention ("egg" for "eggs", singular only when the catalog
  has the word) and quantity 1, so a food gets the same entry and portion at every count;
- candidates code can't weigh for the unit are dropped (Foundation "Eggs, Grade A, Large" for
  "large egg"), unless none would be left.

Checked with no model calls, on the rules arm (the only arm that runs without one): `quantity-v1`
40/40 foods scale; `phrases-test` 74 → 81 in range (7 won, 0 lost); dev 57 → 61 (4 won, 0 lost).
Side effect to watch: for "large egg" the Foundation whole egg is gone, so egg white and egg yolk now
lead the candidates; "Egg, whole, raw" is still in the top 8. The R5 numbers came from the earlier
pipeline and still reproduce from their committed predictions.

**R6.1 frozen (December 10, $0).**
- `phrases-v2`: 174 rows, all test (`eval/sets/v2/phrases-test.jsonl`, sha256 `a597bdf1…`). 5 of 162
  food rows share a USDA food with phrases-v1, and no phrase is identical. Rules: 134 `fdc20`,
  16 `span10`, 6 `near_zero`, 12 `unknown`, 6 `unscored`.
- The owner's four decisions: the cheesecake slice and the medium smoothie are kept but `unscored`
  (no single size is right); orange chicken (1 cup, 660 kcal) is approved as written; the hotcakes
  phrase now says "without syrup or butter", matching its 340 kcal reference.
- `quantity-v2`: 40 foods × 5 quantities, none in quantity-v1 (`eval/sets/quantity/quantity-v2.jsonl`,
  sha256 `af4ddb1c…`).
- `eval.build_sets` and `eval.quantity_set` now take `--version`. phrases-v1's drafts and quantity-v1
  rebuild byte for byte. Every MANIFEST hash checks.
- **Use:** R6.2–R6.4 choose models and settings on the R6 dev set (phrases-test v1) only. phrases-v2
  and quantity-v2 are reserved for R6.5's single final run.

**R6.2 done (December 10, about $0.45).** Untuned few-shot selectors on the R6 dev set, pipeline
`r6.0`, kcal in range alone (with Gemini fallback): Gemma 4 E2B 66.7% (68.8%), Qwen3.5-4B 68.8%
(76.1%), **Gemma 4 E4B 75.4% (79.0%)**, Qwen3.5-9B 73.9% (78.3%); Gemini as the selector 80.4%
(84.8%). E4B beats E2B (+8.7%, p = 0.017); 9B is not distinguishable from E4B and generates about 3×
slower. **R6.4 fine-tunes Gemma 4 E4B.** Details: `nutrition/eval/results/r6-2-size-ladder.md`.

**R6.3 done (December 10, about $0.15).** selector-v4: v2's labels with mentions rewritten by
Qwen3.5-9B the way people type them, guarded so a rewrite that changes the food, or drops a size word
its portion depends on (owner's decision), keeps the original mention; examples rebuilt for the R6.0
pipeline (canonical mention, quantity 1), one gold food per mention, and rewrites near any eval
phrase dropped. 3,242 train (1,229 in new wording), 220 val. Spot check: 50 of 50 `ok` after two
guard fixes; inherited R3 labels still include some wrong ones. Details:
`nutrition/eval/results/r6-3-realistic-mentions.md`.

**R6.4 pilot (December 10, about $0.6): ties its base.** LoRA on Gemma 4 E4B, 1k of selector-v4,
L40S, 10.1 min. R6 dev alone: 73.9% against untuned E4B's 75.4% (9 vs 7 discordant, p = 0.80);
+10.9% over R5's E2B LoRA (p = 0.006). Losses are mostly the plainest-entry label policy ("fried
rice" → without meat, pizza → no cheese) and drink portions. Full run re-estimated at about $1.4.
Details: `nutrition/eval/results/r6-4-e4b-pilot.md`.

**R6.4 pilot 2 (December 10, about $0.6): no gain.** Label fix (no "no meat"/"no cheese" variants
for plain mentions, selector-v5) and standard drink servings in code (pipeline r6.4, re-scored from
cache). Pilot 1 now ties untuned E4B (75.4% each); pilot 2 on selector-v5 trails (72.5%, p = 0.50)
and still picks removal variants, so the bias isn't from the labels. Full run not started. R6 so far
about $1.85.

**R6.5 done (December 11, about $0.35): all three criteria met by P6, the untuned E4B pipeline.**
Pre-registered (`r6-5-preregistration.md`), run once on the sealed `phrases-v2` and `quantity-v2`:
P6 87.2% in range with fallback, against v1 39.1% (+48.1, CI [+39.1, +57.1]) and Gemini direct 78.8%
(+8.3, CI [+0.6, +16.0]); 38/40 foods scale. Secondary: +10.9 over R5's fine-tuned selector
(p = 0.005). Caveat: 55% of phrases-v2 rows are ones where P6 picks the reference's own USDA entry
(37% on dev); on the rest Gemini direct is better. Not deployed; v1 stays in production until the
owner decides. Details: `nutrition/eval/results/r6-5-test.md`.

**What would count as "the story went further":**
- the fine-tuned selector beats its own untuned base on a fresh test set (R5 could not show this, p = 0.34), and
- alone, it holds up on unseen phrasing (R5: 55%), or
- with fallback, it meets criterion 2 against Gemini.

A negative result is still reported, with the same tables.

## Decisions

### Base model: Qwen3.5 small sizes, against Gemma 4 E2B

The newest small Qwen models are **Qwen3.5 0.8B, 2B, 4B and 9B** (Apache 2.0, released February–March 2026). Qwen3.6's open models are 27B dense and 35B-A3B MoE, far bigger than this job needs.

What matters here:

- **Non-thinking by default**, which is what a fast extractor needs.
- **Natively multimodal** (it has a vision encoder). Serve it text-only with vLLM's `--language-model-only`. The vision side becomes useful later for photo logging.
- **New architecture**: hybrid Gated DeltaNet + attention layers, plus multi-token-prediction (MTP) heads that vLLM can use for speculative decoding.
- **Small enough for cheap GPUs**: Unsloth's docs list bf16 LoRA at about 3 GB VRAM for 0.8B, 5 GB for 2B and 10 GB for 4B. One L4 (24 GB) covers all three.

**Plan:** if Qwen3.5 wins the bake-off (below), train 0.8B and 2B first. Add 4B only if both miss criterion 1. The task is narrow, and v1's failures look like data failures, not capacity. Smaller models decode faster on a cheap GPU, start faster, and leave budget for more experiments. "A 2B model beats the old 3B" is also the stronger result.

**Second family, decided by bake-off:** Gemma 4 E2B (Apache 2.0, released April 2, 2026; the smallest Gemma 4, with an effective 2B parameters) runs as a few-shot arm next to Qwen3.5 in Phase 2. The winner on `phrases-dev` is the one fine-tuned, so the base model is chosen by measurement, not by release date. Fine-tune both only if they're within the CI of each other. Before Phase 2, confirm that the pinned vLLM and Unsloth versions load both models.

**Fallback:** if Qwen3.5 tooling (new architecture, vision tower) blocks progress for more than a day, switch to Qwen3-1.7B / Qwen3-4B-Instruct-2507, plain transformers with the most mature tooling. The data, eval and serving code don't change.

### Task: items with grams, not bare totals

> Superseded on December 4 by [the model picks, code computes](#revision-december-4-the-model-picks-code-computes). Kept as the record of the first design; its "direct" read-out stays as a baseline arm.

v1 maps a phrase straight to four totals. v2 outputs each food with its quantity and gram weight, then the macros:

```json
{"items":[{"food":"Egg, whole, raw, fresh","qty":3,"unit":"large","grams":150,
 "kcal":215,"protein":18.8,"carbs":1.1,"fat":14.3}],"status":"ok"}
```

- Quantity and grams make scaling explicit and checkable. The egg bug shows up in one field.
- The same output supports two read-outs, compared in the bake-off and after training:
  - **direct**: sum the model's macros.
  - **grounded**: look up `food` in the USDA table and compute macros from `grams` (code does the arithmetic). Fall back to the model's macros when the match is weak.
- `status: "unknown"` covers phrases with nothing to estimate ("lunch", "dinner"), instead of an invented number.

The API keeps v1's top-level `calories`, `protein`, `carbs` and `fat`, so `web/lib/ai/nutrition-client.ts` works unchanged. It adds `items`, `status` and `model_version`. The prompt and schema carry version strings, recorded with every prediction.

### Data: USDA labels, open-model phrasing

- **Labels come from USDA FoodData Central** (public domain, CC0): per-100 g values × grams from FDC's household portions ("1 large egg" = 50 g). Labels are computed, so there are no teacher errors to inherit.
- **Wording comes from templates plus an open-weights model** (Qwen3.5-9B on Modal). Gemini output stays out of the training data: Gemini's API terms bar using the service to develop competing models, and leaving it out avoids the question. Gemini is still used as an evaluation baseline.
- **NutriBench** (ICLR 2025) is used for evaluation only. Its meal descriptions were built from USDA WWEIA intake data with FNDDS labels. The paper is CC BY-NC-SA 4.0; check the dataset's own license on its project page before downloading.
  - If v1 was trained on NutriBench (its four outputs match NutriBench's labels), v1's NutriBench numbers are contaminated. Mark them so.

### Evaluation before training

v1 was presumably validated on data that didn't look like what the app sends it. v2 freezes a test set of real-shaped inputs before the first training run, and every phase is judged on it.

### Everything as code

The v1 notebook is gone. In v2 every stage is a script under `nutrition/` that runs locally or through `modal run`. Configs, data versions and results are committed; weights and the model card go to the Hugging Face Hub.

## Repo layout

```
nutrition/                      # new Python 3.11 subproject (own venv; no CUDA needed locally)
  README.md                     # how to reproduce every number
  requirements.txt              # local only: modal, pandas, numpy, scipy, rapidfuzz, pydantic, httpx, pytest
  common/
    schema.py                   # output JSON schema, pydantic models, prompt + schema versions
    fdc.py                      # load FDC tables: foods, per-100 g nutrients, household portions
    match.py                    # food name → FDC entry (exact, fuzzy, embedding) with a confidence
  data/
    fetch_fdc.py                # download FDC CSVs (Foundation, SR Legacy, FNDDS) → data/raw/ (gitignored)
    build_foods.py              # ~2–3k common foods with per-gram macros and portions
    make_specs.py               # sample (food, quantity, unit) specs and compute their labels
    write_phrases.py            # Modal: Qwen3.5-9B writes phrasings for specs (vLLM batch job)
    verify.py                   # reject phrasings that drop or change a food or a quantity
    split.py                    # food-disjoint splits, near-duplicate and contamination checks
    DATASHEET.md
  eval/
    sets/                       # frozen JSONL test sets + SHA-256 MANIFEST
    run.py                      # --backend v1|gemini|vllm|v2 --set NAME → predictions JSONL (cached)
    score.py                    # in-range, MAE/MAPE, scaling error, item P/R, bootstrap CIs, paired tests
    tests/                      # scorer unit tests
    results/                    # committed summaries (JSON + markdown)
  train/
    sft.py                      # Modal: LoRA SFT → adapter + merged weights + metrics on a Volume
    rl.py                       # Modal: GRPO or DPO (Phase 7)
    configs/                    # one YAML per run
  serve/
    app.py                      # Modal: vLLM endpoint, v1 contract + items/status/model_version
    loadtest.py                 # warm/cold latency, concurrency sweep, $ per 1k requests
  MODEL_CARD.md
```

Heavy GPU dependencies (torch, vLLM, Unsloth) live only inside pinned Modal images.

## Phases

### Phase 0: setup and recovery (1–2 days, $0)

- Install the Modal CLI (`pip install modal`, then `modal setup`) and confirm the Starter plan's $30/month credits.
- Apply for Modal's academic credits. Its pricing page says graduate students can get up to $10k in compute credits. Budget for $30/month anyway.
- **Recovery check (about 15 minutes, read-only):**
  - In the Modal dashboard, open `fitcore-nutrition-api` and any Volumes it mounts.
  - A LoRA adapter folder holds `adapter_config.json` (base model, rank, target modules). Training checkpoints hold `trainer_state.json` (steps, loss curve).
  - Check your Hugging Face account for pushed datasets or adapters.
  - Write down whatever you find in MODEL_CARD.md under "v1".
- Create the `nutrition/` skeleton and venv. Gitignore raw data and checkpoints.
- Download FDC (Foundation Foods, SR Legacy, the latest FNDDS). Download NutriBench once its license checks out.
- Modal hygiene, from the first script:
  - Every function gets an explicit `timeout`.
  - Training writes checkpoints and metrics to a `modal.Volume`, because Starter keeps logs for one day only.
  - No always-on containers; endpoints scale to zero.

**Deliverable:** skeleton, data download, README stub.

### Phase 1: evaluation sets and harness (week 1, $0)

Build these and freeze them before any training. Record each file's SHA-256 in `eval/sets/MANIFEST`.

| Set | Size | Tests | Labels |
| --- | --- | --- | --- |
| `phrases-dev`, `phrases-test` | ~100 + ~150–200 | Real-shaped single-food phrases, like the ones the Gemini split sends. Start from the 44 phrases in `web/lib/ai/eval/fixtures/quick-log-recordings.json`. Add counts, fractions, units (g, oz, cup, tbsp, slice), sizes, brands, cooking methods, drinks and zero-calorie items, supplements, vague portions and non-foods. Tag each item by category. | FDC or the brand's label, with the Quick Log scorer's range rule: FDC ±20% (±10% around the small–large span when only a count is given), brand labels ±10%, vague portions unscored |
| `quantity` | ~40 foods × {½, 1, 2, 3, 4}, plus unit variants | Scaling (the egg bug) | Ratio to the one-unit estimate |
| `unseen-foods` | ~300 | Generalization to foods held out of training | FDC, computed |
| `nutribench` | ~500 sampled US meals, natural and metric serving pairs | External benchmark, multi-food meals | Dataset labels |
| `robustness` | ~100 | Typos, slang ("2 eggs n toast"), mixed units, non-food phrases | Same rule as `phrases` |

- `phrases-test` runs only at milestones: the end of Phase 2, the ship candidate and the RL model. This mirrors the Quick Log holdout.
- Draft candidates and FDC references with a script; review every label by hand (about 3 hours for 300 items).

**Metrics:**

- in-range rate (the headline number);
- calorie MAE and MAPE, macro MAE;
- scaling error on `quantity`;
- item precision and recall on multi-food inputs;
- JSON validity, and `unknown` precision and recall;
- latency p50/p95, warm and cold, and $ per 1k requests (Phase 5);
- on NutriBench, also its own metric (carbs within ±7.5 g, "Acc@7.5"), so results sit next to the paper's. The paper's best is GPT-4o with chain-of-thought at 66.8%; a fine-tuned Gemma2-27B reached 61.7%. Our sample differs, so compare with care.

**Statistics:**

- 95% bootstrap CIs on every number, always with n.
- A paired test for every "better than" claim: exact McNemar for in-range rate, paired bootstrap for MAE.
- When a CI is too wide to decide, say so.

**Harness:** `run.py` calls any backend (the v1 Modal URL, Gemini, a vLLM model, v2) and caches predictions. `score.py` is deterministic and unit-tested. The end-to-end Quick Log eval (`npm run eval:quicklog`) stays as it is and is re-run in Phase 6.

**Deliverable:** frozen sets, harness, scorer tests.

### Phase 2: baseline bake-off (week 2, ~$1–2)

Run on the dev sets only:

| Arm | System |
| --- | --- |
| B0 | v1, the current Modal endpoint |
| B1 | Gemini 3.5 Flash-Lite, prompted for the same JSON |
| B2 | Qwen3.5 0.8B / 2B / 4B and Gemma 4 E2B, few-shot, direct read-out |
| B3 | Same models few-shot, grounded read-out (model gives food + grams, code computes) |

B3 is the control. If prompting plus a USDA lookup already matches Gemini, fine-tuning's job shifts to latency, size and robustness, and the write-up says so.

**Gate:** pick the read-out (direct, grounded or a hybrid), the model family and the sizes to fine-tune. Run `phrases-test` once for B0, B1 and the best untuned arm, to fix the reference numbers.

### Phase 3: training data v1 (weeks 2–3, ~$1–2)

1. **Food table.** Combine FNDDS (foods Americans report eating, with household portions), SR Legacy (adds fast-food and restaurant items) and Foundation Foods. Keep ~2–3k common foods, each with per-100 g energy, protein, carbohydrate and fat (FDC nutrient ids 1008, 1003, 1005, 1004) and its portions.
2. **Specs.** Sample (food, quantity, unit) combinations: counts 1–6, fractions, grams and ounces, cups and spoons, small/medium/large, cooking methods. Each label is computed: grams × per-gram values.
3. **Phrasing.**
   - Templates give exact coverage.
   - Qwen3.5-9B on Modal (one vLLM batch job on an L40S) writes casual, varied phrasings.
   - About 20% are multi-food sentences, for NutriBench-style input.
   - A small share are vague or non-food phrases labeled `unknown`.
4. **Verification.** Drop any phrasing that loses or changes a food or a quantity (number parsing plus a name check).
5. **Splits and contamination.** Use a food-disjoint split for held-out foods. Remove near-duplicates of every eval item (normalized n-grams and embedding similarity) and write a contamination report. Food-level overlap with NutriBench is expected, since both come from USDA survey data; sentence-level overlap is not allowed.
6. **DATASHEET.md**: sources, licenses, counts per category, known gaps (US foods, English only).

Start at 10–20k examples.

### Phase 4: SFT and iteration (weeks 3–4, ~$5–12)

- **Training script.** `train/sft.py` runs on an L4 (A10 as an alternative):
  - Unsloth LoRA, r = 16–32 on all linear layers, bf16, 1–3 epochs.
  - Loss on the assistant reply only, a fixed seed, and one YAML config per run.
  - It writes the adapter, merged weights and metrics to a Volume.
  - If Unsloth fights the new architecture, fall back to TRL + PEFT.
- **First runs:** the sizes the Phase 2 gate picked (Qwen3.5 0.8B and 2B, or Gemma 4 E2B) on data v1.
- **Ablations**, each changing one thing:
  - data size: 2k / 5k / 20k;
  - templates only vs templates + model-written phrasings;
  - LoRA vs full fine-tune (0.8B only, which is cheap);
  - direct vs grounded read-out.
- **Seeds:** ablations run once; the final comparison (ship candidate against the runner-up setting) is trained with 3 seeds and reported as mean and range, so a gain smaller than run-to-run noise isn't claimed. At an estimated $0.2–1.5 per run this costs a few dollars.
- **Tracking:** every run logs its config, data version, loss curve and dev scores to Weights & Biases (free tier) as well as the Volume.
- **Error analysis:** bucket dev errors by tag (count, unit, brand, cooking method, multi-food, unseen food, unknown). Generate targeted data for the worst buckets, train again, re-measure. Keep a data changelog with each version's eval deltas.
- **Gate:** the candidate beats B0, isn't clearly worse than B1 on `phrases-dev`, and meets criterion 3. Then run `phrases-test` once.

Cost per run (estimate; calibrate with a short pilot run first): 0.8B $0.2–0.5, 2B $0.5–1.5, 4B $1.5–3.

### Phase 5: serving v2 (weeks 4–5, ~$2–4)

`serve/app.py` runs on an L4:

- vLLM with the merged weights and `--language-model-only`;
- JSON-schema structured output and greedy decoding;
- `@modal.concurrent`, so one warm container batches parallel requests (this fixes the queued second food);
- scale to zero with a short idle window.

It keeps v1's request/response contract and adds the new fields.

Each experiment is measured on latency and on eval quality. A faster setting must not cost quality beyond the CI.

**Headline: cold start.** Cold starts are where users waited 20–60 s and once lost an entry, so they're the first experiment. Modal's GPU memory snapshots restore a vLLM server that was put to sleep after its first start (vLLM sleep mode plus `experimental_options={"enable_gpu_snapshot": True}`). Modal reports vLLM startup for Qwen2.5-0.5B falling from 45 s to 5 s, and for Ministral 3B from about 118 s to 12 s. These are vendor numbers, and the feature is alpha (torch.compile can make snapshot creation fail).

| Arm | Setup |
| --- | --- |
| C0 | default vLLM start |
| C1 | eager mode (no CUDA-graph capture) |
| C2 | GPU memory snapshot |

At least 10 cold starts per arm after the idle window, with failed snapshot restores counted, not dropped. Report the median, the spread and the breakdown from Modal logs, plus warm latency per arm (eager mode may be slower warm).

Then, one change at a time:

| Experiment | Options |
| --- | --- |
| Precision | bf16 vs FP8 (the L4 supports FP8) |
| Decoding | with and without MTP speculative decoding |
| Output length | full items vs grams-only (the grounded read-out needs fewer tokens) |
| Structured output | JSON-schema constrained vs free decoding plus validation |
| Hardware (optional) | llama.cpp GGUF on CPU containers: no GPU cold start and cheaper per hour, but slower per token |

`serve/loadtest.py` measures:

- warm latency, n ≥ 30;
- cold starts after the idle window, n ≥ 10, with a breakdown from Modal logs;
- a concurrency sweep at 1, 4 and 16;
- $ per 1k requests.

### Phase 6: integrate and ship (week 5, ~$1–5)

- **Deploy:** a new Modal app (`fitcore-nutrition-v2`). Keep v1 deployed for rollback, and switch `NUTRITION_PARSE_API_URL`.
- **Decide how `status: "unknown"` reaches Quick Log.** Today a non-transient error from the nutrition call fails the whole entry (`addNutrition` in `web/lib/ai/quick-log-parser.ts`). Treating "unknown" like a miss, so the entry keeps Gemini's estimate, is a small change with tests.
- **Revisit the 8 s budget** against the measured p95.
- **Measure in the app:** re-run the Quick Log eval live (dev subset and holdout, baseline vs candidate) and the warm/cold latency script, following `docs/quick-log-eval.md`.
- **Publish and document:**
  - weights and MODEL_CARD.md on the Hugging Face Hub (Apache 2.0: the base model is Apache 2.0 and the labels are CC0);
  - `docs/nutrition-model-eval.md`, with every number and where it came from;
  - updates to AGENTS.md, README.md and DEVELOPMENT.md (model name, nutrition path).

### Phase 7: RL post-training (stretch, week 6+, ~$5–15)

Run GRPO from the best SFT checkpoint, using TRL's GRPOTrainer (with vLLM generation) or Unsloth, on an L40S. Every reward is computed from the USDA labels, with no judge model:

| Reward | Signal |
| --- | --- |
| Format | the reply parses and matches the schema |
| Items | F1 between predicted and labeled foods |
| Accuracy | per item, max(0, 1 − abs(ln(pred / true)) / ln 1.5), on grams and on kcal |
| Unknown | plus for `unknown` on vague or non-food phrases; minus for an invented number there, and for `unknown` on answerable phrases |
| Length | a small penalty past the expected length |

- **Prompts:** the training split, oversampling buckets where SFT is still wrong.
- **Logging:** every reward component, KL and reply length.
- **Reward hacking to watch for:**
  - always answering `unknown`;
  - collapsing to typical gram weights;
  - dropping items to protect precision.
- **Cheaper alternative:** on-policy DPO. The rejected reply is the SFT model's wrong answer; the chosen reply is the USDA-correct one.
- **Report:** SFT vs SFT + RL on the frozen sets, with CIs.

## Budget

Modal Starter has $30/month in free credits, up to 10 GPUs at once, logs kept for one day, and no spending caps. Per-hour GPU prices below are the per-second rates on Modal's pricing page (December 2026) × 3,600:

| GPU | $/hour |
| --- | --- |
| T4 | 0.54 |
| L4 | 0.74 |
| A10 | 0.99 |
| L40S | 1.99 |
| A100 80 GB | 2.69 |
| H100 | 4.29 |

| Phase | Hardware | Estimate |
| --- | --- | --- |
| 0–1 Setup, eval sets | your laptop | $0 |
| 2 Bake-off | L4 | $1–2 |
| 3 Phrasing with the 9B model | L40S, under an hour | $1–2 |
| 4 SFT and ablations (~10 runs) | L4 / A10 | $5–12 |
| 5 Serving experiments | L4 | $2–4 |
| 6 Live eval and a month of serving | L4 | $1–5 |
| 7 RL (2–3 runs) | L40S | $5–15 |
| **Total** | | **~$15–40, about 1–2 months of free credits** |

These are planning estimates; replace them after the first pilot run.

- Gemini is used only for baseline B1 (Flash-Lite, 500 free requests a day).
- If credits run short, SFT runs also fit on Kaggle's free GPUs, because the scripts are plain Python inside a thin Modal wrapper.

## Milestones

Each milestone stands on its own: stopping after any of them still leaves a true, measured result to report.

| Milestone | Phases | What it lets you claim |
| --- | --- | --- |
| M1 Benchmark | 0–2 | A frozen real-input benchmark; v1, Gemini and the untuned models on it, with CIs |
| M2 Fine-tune | 3–4 | v2 against v1 and Gemini on `phrases-test`, per category, with seeds and ablations |
| M3 Serve | 5–6 | Warm p95, cold start per arm, $ per 1k requests; v2 in production |
| M4 RL (stretch) | 7 | SFT vs SFT + GRPO on the frozen sets; only after M2 meets its gate |

## Timeline

About 10–15 hours a week:

| Week | Work | Milestone |
| --- | --- | --- |
| 0 | Phase 0 | Skeleton, data downloaded, recovery notes |
| 1 | Phase 1 | Frozen test sets and harness |
| 2 | Phases 2–3 | Baseline table, data v1 |
| 3 | Phase 4 | First fine-tuned models and ablations |
| 4 | Phases 4–5 | Data v2, served endpoint, latency numbers |
| 5 | Phase 6 | v2 in production, eval doc published |
| 6+ | Phase 7 | RL results |

## Risks

| Risk | Mitigation |
| --- | --- |
| Qwen3.5 tooling problems (new architecture, vision tower) | Pin versions; fall back to Qwen3-1.7B / 4B-2507 after one lost day |
| GPU memory snapshots fail (alpha feature) | Count failed restores in the results; C1 (eager mode) is the fallback |
| Synthetic data doesn't transfer to real input (v1's likely failure) | Real-shaped test set as the headline; model-written phrasings with slang and typos; the error-analysis loop |
| Wrong USDA match in the grounded read-out | Measure matching accuracy separately; confidence threshold; fall back to the model's macros |
| Credits run out | Pilot runs first; `timeout` on every function; Kaggle for SFT; academic credits |
| No spending caps on Starter | Check the usage page after every run; no always-on containers |
| Logs vanish after a day | Metrics and logs go to a Volume (and to W&B, if you want charts) |
| Vague portions have no defensible label | Same rule as today: not scored |
| Over-claiming again | Resume numbers come only from `docs/nutrition-model-eval.md`, each with its test set, n and CI |

## What it gives the resume (measured, R5)

The original placeholders assumed a direct-macro fine-tune would win; it didn't. What R5 supports:

> Rebuilt FitCore's nutrition estimator after error analysis showed the production fine-tune
> ignored quantities: a retrieve-select-compute pipeline over USDA FoodData Central (hybrid
> BM25 + embedding retrieval, an LLM selector, macros computed in code) raised in-range calorie
> estimates from 44.9% to 78.3% (+33 points, 95% CI [+23, +43], n = 138) on a held-out,
> pre-registered test set.

> Fine-tuned Gemma 4 E2B selectors with LoRA on Modal for about $3; showed by pre-registered test
> that the fine-tune did not beat an untuned 4B model (p = 0.34) and traced the gap to synthetic
> training mentions, so the candidate was not shipped.

Serving numbers (latency, cold start, cost per 1k requests) come after Phase 5, if a candidate ships.

Interview stories this creates:

1. Why v1 failed, and how a frozen real-input test set catches that kind of failure.
2. Direct vs grounded read-out, decided by ablation rather than taste.
3. Reward design for GRPO, and the reward hacking you saw.
4. Cold starts, GPU vs CPU serving and cost on a free tier.

## Later

- Distill the Gemini split into the same model, so Quick Log needs no Gemini call when Modal is warm.
- Photo logging with Qwen3.5's vision side, evaluated on Nutrition5k (check its license).
- Store user corrections (input, model answer, corrected values) as preference data. Today a correction only sends an analytics event with a changed-field count.

## Open questions

1. What did the recovery check find (v1's base model, dataset, LoRA settings)?
2. Is a third top-level subproject, `nutrition/`, acceptable?
3. Start with 0.8B + 2B (recommended), or include 4B from the start? (Applies if Qwen3.5 wins the bake-off against Gemma 4 E2B.)

## Sources

- Modal pricing and Starter plan: <https://modal.com/pricing>
- Qwen3.5-2B model card (license, architecture, thinking mode, vLLM flags): <https://huggingface.co/Qwen/Qwen3.5-2B>
- Qwen3.6 open models: <https://qwen.ai/blog?id=qwen3.6-27b>
- Gemma 4 (sizes, Apache 2.0 license): <https://blog.google/innovation-and-ai/technology/developers-tools/gemma-4/>
- Modal GPU memory snapshots: <https://modal.com/blog/gpu-mem-snapshots>; vLLM example: <https://modal.com/docs/examples/vllm_snapshot>
- Unsloth Qwen3.5 fine-tuning (VRAM figures; German page): <https://unsloth.ai/docs/de/modelle/qwen3.5/fine-tune>; notebook index: <https://unsloth.ai/docs/get-started/unsloth-notebooks>
- NutriBench: <https://arxiv.org/abs/2407.12843>; project page: <https://mehak126.github.io/nutribench.html>
- USDA FoodData Central: <https://fdc.nal.usda.gov/>
- Gemini API Additional Terms (April 2025 archive): <https://ai.google.dev/gemini-api/terms-archive/terms_04_03_25>
