# nutrition/: FitCore nutrition model v2

Research on turning one food phrase
("3 eggs") into items with grams and macros: data, evaluation, training and serving. The app does
not call anything in this directory. Plan and success criteria:
[`docs/archive/nutrition-model-v2-plan.md`](../docs/archive/nutrition-model-v2-plan.md). Every reported
number must reproduce from a command in this file and a committed config.

## Results (R6.5, `phrases-v2`, run once, pre-registered)

The v2 design: a model **picks** a USDA entry and a portion from retrieved candidates, and code
**computes** grams and macros. Resolved estimates trace to USDA rows. Gemini supplies a separate
fallback for unresolved foods. Quick Log does not call this pipeline: it runs
on Gemini, with an untuned Gemma 4 on Google's API as the last resort. The fine-tuned v1 model
is [public on Hugging Face](https://huggingface.co/G1lollipop/qwen2.5-3b-nutrition-final) under the Qwen
Research License, for research and evaluation only ([model card](MODEL_CARD.md)).

| Arm (n = 156 scored phrases, fresh set) | kcal in range [95% CI] |
| --- | --- |
| v1 baseline (fine-tuned Qwen2.5-3B, direct macros) | 39.1% [31.8, 46.9] |
| R5's candidate (LoRA Gemma 4 E2B selector) + fallback | 76.3% [69.0, 82.3] |
| Gemini 3.5 Flash-Lite answering directly | 78.8% [71.8, 84.5] |
| **P6, untuned Gemma 4 E4B pipeline + Gemini fallback** | **87.2% [81.0, 91.5]** |
| Gemini as the selector in the same pipeline + fallback | 87.8% [81.8, 92.1] |

- **All three criteria met:** +48.1 points over v1 [+39.1, +57.1]; +8.3 over Gemini direct
  [+0.6, +16.0] (the limit was −10); counts scale for 38 of 40 foods (limit 90%).
- **R6 beat R5 on fresh data:** +10.9 points over R5's fine-tuned selector, p = 0.005. Alone, R5's
  LoRA drops to 50% on unseen phrasing; untuned E4B holds 81.6%.
- **Caveat:** P6's lead over Gemini comes from phrases where it picks the reference's own USDA
  entry (55% of this set, 37% of the dev set). Where it picks another entry, Gemini direct is
  better (85.7% against 75.7%), and on the dev set P6 trailed Gemini by 3.6 points. See
  [r6-5-test.md](eval/results/r6-5-test.md).
- **Model selection.** The [R6.4 LoRA pilots](eval/results/r6-4-e4b-pilot.md) compared different
  prompts. With prompts matched, [R7a](eval/results/r7a-controls.md) found an inconclusive
  +2.9 percentage point gain for the v4 adapter on dev (95% CI −2.2 to +8.0).
- **Serving.** P6 served Quick Log on Modal in December 2026, until Quick Log moved to Gemini alone to
  avoid cold starts. The [service guide](serve/README.md) keeps the deployment steps and measurements.

Earlier, R5 on `phrases-test` (now the R6 dev set): v1 44.9%, R5's candidate 78.3%, Gemini direct
82.6%; criterion 1 met, 2 and 3 not ([r5-test.md](eval/results/r5-test.md)).

## R7: controls and one E2B LoRA pilot (reused dev set, exploratory, closed)

R7 ran after R6.5 on the **R6 dev set** (`phrases-test` v1, 138 scored), which had already been
used for tuning. These are dev findings, not sealed-set results, and they don't change the R6.5
table above.

- **R7a, controls** ([r7a-controls.md](eval/results/r7a-controls.md)): the parse and candidates
  are fixed to untuned E4B's, and the selector model and its prompt vary.
  - **Size:** untuned E4B selects better than untuned E2B with the same few-shot (FS) prompt:
    104 vs 91, +13 net, p = 0.004. Without examples (zero-shot, ZS) the gap is +6 (p = 0.24).
  - **Correction to R6.4:** its 104/104 "tie" compared a ZS LoRA with an FS base. With the prompt
    matched, the v4 LoRA is +2.9 points over E4B ZS [−2.2, +8.0], which is inconclusive.
- **R7b, one pre-registered E2B LoRA pilot on 1k selector-v5**
  ([pre-registration](eval/results/r7b-preregistration.md) ·
  [attempt 1, cancelled](eval/results/r7b-pilot.md) · [retry 1](eval/results/r7b-retry1.md)):
  - **Result:** 98/138 against untuned E2B ZS's 94/138, net +4 (p = 0.48).
  - **Both resource gates not met:** +4 against at least +5 overall, and +2 against at least +3
    outside the 3 rows where the baseline's JSON was malformed.
  - **Decision: the LoRA experiment is closed.** No second seed, more data or tuning.
  - **References kept:** untuned E4B FS for quality, untuned E2B as the smaller baseline.
  - **Post hoc only:** one LoRA reply ("14 walnut halves" → 9,156 kcal, from a 50-halves cup
    portion × 14) raised the paired MAE from 30.4 to 100.4. Without that row it is 30.5 against
    32.1.
- **Spend:** R7 cost about $0.7–0.8 of Modal, estimated: R7a about $0.2, R7b about $0.54 including
  the cancelled attempt.

## R8: batch inference benchmark pilot (E4B vs E2B on one L40S, exploratory)

**Scope:**
- The frozen R6 dev few-shot selection workload: 143 unique conversations, 138 scored ids.
- Untuned E4B (arm A) against untuned E2B (arm B), each in one Modal L40S container.
- vLLM 0.34.0 offline `llm.chat`, greedy decoding.
- Batch sizes 1, 8, 32 and 143, three repeats each, after a provider-token calibration warm-up
  (protocol v2).
- Report: [r8-ab-pilot-v2.md](eval/results/r8-ab-pilot-v2.md). Plan:
  [r8-inference-plan.md](eval/results/r8-inference-plan.md).

**Results:**
- **Quality:** A was 104/138 in range, and B 89/138. B − A was −15/138 at batch 143, p = 0.0015.
  E4B stays the quality reference.
- **Throughput,** median requests/s at batch 1 / 143:
  - A: 4.62 / 118.6;
  - B: 8.97 / 161.0.
- **Spend:** about $0.44 of Modal for this pilot stage, estimated. This includes the first attempt,
  which failed closed on output binding (see [r8-ab-pilot.md](eval/results/r8-ab-pilot.md)).

**Caveats:**
- **Repeated prompts:** every measured pass reused prompts the engine had already seen, with prefix
  caching on. Cache hits were not recorded, so the numbers are not novel-prompt or uncached figures.
- **Not measured:** online latency, concurrency, cold starts or production traffic.
- **Sample size:** one container per arm.
- **Historical E2B control:** it was 91 on an L4, against 89 here; the cause is not established.

**Prefix caching ON vs OFF (N13):** this was a pre-registered control on fresh E4B runs, one L40S
container per condition.
- **Throughput:** at batch 32, it was **8.73× higher with caching on** (63.58 vs 7.28 requests/s).
- **Quality:** 104/138 in range with caching on and 103/138 with it off.
- **What follows:** the throughput figures above are cache-assisted. No cache-hit rate was measured.

Details are in the [cache study](eval/results/r8-cache-study.md). Total R8 spend is about $0.88,
estimated.

**R8 follow-up material:**
- [Engineering case study](eval/results/r8-systems-review.md): a 30-second summary, the decision,
  the evidence, and the binding and transport failures and how they were recovered.
- [Prefix-caching pre-registration](eval/results/r8-cache-plan.md), run in N13. Its integration is
  `serve/r8_cache_core.py`, `serve/r8_cache_modal.py` and `eval/r8_cache_driver.py`.
- Reproducible analysis of the two pilot runs, offline and read-only:
  `python -m eval.r8_cache_analysis --run-a <A run> --run-b <B run>`. The figure is regenerated by
  `python -m eval.r8_cache_figures ... --check`.

Write-ups, in order: [phase 2 baselines](eval/results/phase2-baselines.md) ·
[phase 4 direct fine-tunes](eval/results/phase4-first-runs.md) · [R1 retrieval](eval/results/r1-retrieval.md) ·
[R2 pipeline](eval/results/r2-pipeline.md) · [R2b catalog](eval/results/r2b-catalog.md) ·
[R3 selector data](eval/results/r3-selector-data.md) · [R4 selector runs](eval/results/r4-selector-pilot.md) ·
[R5 pre-registration](eval/results/r5-preregistration.md) · [R5 test](eval/results/r5-test.md) ·
[R6.2 size ladder](eval/results/r6-2-size-ladder.md) · [R6.3 realistic mentions](eval/results/r6-3-realistic-mentions.md) ·
[R6.4 E4B pilots](eval/results/r6-4-e4b-pilot.md) · [R6.5 pre-registration](eval/results/r6-5-preregistration.md) ·
[R6.5 test](eval/results/r6-5-test.md) · [R7a controls](eval/results/r7a-controls.md) ·
[R7b pre-registration](eval/results/r7b-preregistration.md) · [R7b attempt 1](eval/results/r7b-pilot.md) ·
[R7b retry 1](eval/results/r7b-retry1.md) · [R8 plan](eval/results/r8-inference-plan.md) ·
[R8 pilot attempt 1](eval/results/r8-ab-pilot.md) · [R8 A/B pilot](eval/results/r8-ab-pilot-v2.md) ·
[R8 cache study](eval/results/r8-cache-study.md).
Recorded Modal spend from Phase 4 through R6: about $7.50 (Phase 4 $1.70, R2–R2b $0.30, R4 $2.95,
R5 $0.35, R6 about $2.2). R7 added about $0.7–0.8 and R8 about $0.88 (N10–N13, including the $0.44 N13 cache study; both
estimated).

Reproduce the R6.5 and R5 criteria and result tables from the committed predictions (no model calls).
The seen/unseen breakdown that follows them needs `data/build/selector-v2/train.jsonl`, which is not in
git, so in a fresh clone the scripts stop there:

```bash
python -m eval.r65_report
python -m eval.r5_report
```

## Evaluation

```bash
python -m eval.build_sets draft     # specs → drafts + review sheet (eval/drafts/README.md)
python -m eval.build_sets freeze    # after review → eval/sets/phrases-{dev,test}.jsonl + MANIFEST
python -m eval.run --backend v1 --set dev                      # legacy v1 Modal endpoint
python -m eval.run --backend gemini --set dev                  # gemini-3.5-flash-lite (--model to change)
python -m eval.score --set dev --pred A.jsonl --pred B.jsonl   # B vs A, paired
```

- Harness: [`eval/run.py`](eval/run.py). Raw replies are cached in `eval/cache/` (gitignored) by backend,
  model, prompt version and phrase, so re-runs are free and interrupted runs resume. Provider failures
  (429/503/timeouts) are retried and never written as predictions. Predictions and a `.meta.json` with
  counts go to `eval/results/predictions/`. The Gemini key is read from `GOOGLE_AI_STUDIO_API_KEY`
  (environment or `web/.env.local`); Gemini's free daily quota is shared with production.
- The prompt for prompted baselines is [`common/prompt.py`](common/prompt.py) (version `p1`).

- Phrase specs: [`eval/specs/phrases.py`](eval/specs/phrases.py). References are FDC ids plus a household
  portion or weight; kcal ranges are computed, never typed in.
- Scorer: [`eval/score.py`](eval/score.py). In-range rate with Wilson 95% CIs (also per category), kcal
  MAE with a bootstrap CI, `unknown` precision and recall, the false-`unknown` rate, and for each pair
  of backends the paired difference with a bootstrap CI plus an exact McNemar test.
- `phrases-test` is run only at milestones (plan, Phase 1).

## Setup

Python 3.11+ (developed on 3.14). No GPU or CUDA locally: torch, vLLM and Unsloth live only
inside pinned Modal images.

```bash
cd nutrition
python -m venv .venv
.venv/Scripts/pip install -r requirements.txt        # Windows
# .venv/bin/pip install -r requirements.txt          # macOS/Linux
.venv/Scripts/modal setup                             # one-time Modal login (browser)
```

## Data

USDA FoodData Central (public domain, CC0) is the only source of labels.

```bash
python data/fetch_fdc.py           # download + extract into data/raw/ (gitignored)
python data/fetch_fdc.py --verify  # check files against the pinned SHA-256s, no network
```

[`data/fdc_sources.json`](data/fdc_sources.json) pins the release, size and SHA-256 of each file:

| Key | Release | Foods with all four macros |
| --- | --- | --- |
| `foundation` | Foundation Foods, 2026-10-29 | 429 |
| `sr_legacy` | SR Legacy, 2018-04 | 7,793 |
| `survey_fndds` | FNDDS (survey foods), 2024-10-31 | 5,431 |

[`common/fdc.py`](common/fdc.py) loads them into one foods table (macros per 100 g) and one
portions table ("1 large" = 50 g); its docstring lists the per-release quirks it handles.
Labels are only ever computed as grams × per-gram values (`label_for`).

Training data (details and counts in [`DATASHEET.md`](DATASHEET.md)):

```bash
python -m data.foods          # food table -> data/build/foods.jsonl
python -m data.make_examples  # template examples with computed labels -> data/build/
```

**NutriBench** (evaluation only) is CC BY-NC-SA 4.0. It is not redistributed here: the eval
set stores the sampled example ids and a hash, and a script downloads the rows.

## Tests and lint

```bash
.venv/Scripts/python -m pytest -q
.venv/Scripts/python -m ruff check . && .venv/Scripts/python -m ruff format --check .
```

On the Windows dev machine, add `-p no:cacheprovider --basetemp=<a new temp path>` to pytest.

CI ([`nutrition-ci.yml`](../.github/workflows/nutrition-ci.yml)) runs `ruff check .` and pytest on
Python 3.12, the Modal image's version, with the versions pinned in
[`requirements-ci.txt`](requirements-ci.txt) (the command that regenerates it is at its top; see
[Dependency updates](../docs/dependency-updates.md#nutrition-ci-lock-refresh-with-its-resolver) for
when and how to refresh it). Its
checkout leaves out `eval/sets`, `eval/drafts` and `eval/results`, so it skips the few-shot overlap
test, which reads every frozen set. Tests that need the local catalog use a synthetic one in
`tests/fixtures` or skip.

## Layout

| Path | Contents |
| --- | --- |
| `common/schema.py` | Output contract (`Prediction`, `Item`), schema and prompt versions, JSON schema for constrained decoding |
| `common/fdc.py` | FDC loaders and label computation |
| `data/` | Download, food table (`foods.py`) and example generator (`make_examples.py`); `raw/` and `build/` are gitignored |
| `pipeline/` | Retrieve (`retrieve.py`, hybrid BM25 + bge-small), select prompts (`prompts.py`), compute (`compute.py`, `quantity.py`), catalog and preference policy |
| `eval/` | Frozen sets (`sets/`, hashes in `MANIFEST`), harness, scorers, pipeline runner (`pipeline_run.py`), R5 report |
| `train/` | Modal LoRA SFT (`sft_modal.py`) and one config per run (`configs/`) |
| `serve/` | vLLM on Modal: the authenticated v2 service (`p6_modal.py`), batch inference (`bakeoff_modal.py`) and the R8 benchmarks |
| `tests/` | Unit tests with tiny FDC fixtures |
