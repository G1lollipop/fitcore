# Nutrition model v2: plan

Proposal, December 2, 2026; revised December 3 (Gemma 4 bake-off arm, cold start as the headline serving result, training seeds, standalone milestones, the "why not Gemini" case). Nothing here is built yet. Costs and latencies marked "estimate" are planning figures, to be replaced by measurements.

## Why a v2

The production nutrition model (Qwen2.5-3B + LoRA on Modal, app `fitcore-nutrition-api`) is the weakest part of Quick Log. From the [Quick Log evaluation](quick-log-eval.md):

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

## What it gives the resume (fill in only after the numbers exist)

> Rebuilt FitCore's nutrition model after error analysis showed the old fine-tune ignored quantities (72 kcal for one to three eggs): LoRA-fine-tuned Qwen3.5-2B on 20k examples labeled from public-domain USDA data, then trained it with GRPO on rewards computed from those labels; in-range estimates rose from 6/14 to X/N (95% CI …) on held-out real inputs, against Gemini's Y/N.

> Served it with vLLM on Modal (JSON-constrained decoding, continuous batching, FP8): warm p95 from 7.4 s to X ms and cold starts from 20–60 s to X s, at $X per 1k requests.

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
