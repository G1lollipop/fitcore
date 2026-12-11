# nutrition/: FitCore nutrition model v2

Data, evaluation, training and serving for the model that turns one food phrase
("3 eggs") into items with grams and macros. Plan and success criteria:
[`docs/nutrition-model-v2-plan.md`](../docs/nutrition-model-v2-plan.md). Every reported
number must reproduce from a command in this file and a committed config.

## Results (R5, `phrases-test`, run once, pre-registered)

The v2 design: a model **picks** a USDA entry and a portion from retrieved candidates, and code
**computes** grams and macros. Every number traces to a USDA row. A food the selector can't
resolve falls back to Gemini's estimate, as Quick Log does today.

| Arm (n = 138 scored phrases) | kcal in range [95% CI] |
| --- | --- |
| v1, production today (fine-tuned Qwen2.5-3B, direct macros) | 44.9% [36.9, 53.3] |
| Untuned Qwen3.5-4B pipeline + Gemini fallback | 73.9% [66.0, 80.5] |
| **P: LoRA Gemma 4 E2B selector + Gemini fallback (the candidate)** | **78.3% [70.7, 84.3]** |
| Gemini 3.5 Flash-Lite answering directly | 82.6% [75.4, 88.0] |
| Gemini as the selector in the same pipeline + fallback | 84.1% [77.0, 89.2] |

- **Beats v1:** +33.3 points [+23.2, +42.8], McNemar p < 0.0001 (criterion 1 met).
- **Does not ship:** the CI against Gemini reaches −11.6 points (limit −10), and counts scale
  for 31 of 40 foods (limit 90%). The plan's rule says it doesn't ship, so production still runs v1.
- **The LoRA itself is not shown to help:** +4.3 points over the untuned 4B pipeline, p = 0.34.
  Alone, the selector falls to 55% on mentions phrased unlike its synthetic training data.
- **What did help:** the architecture. Retrieve-select-compute plus an abstaining selector beats
  direct-macro fine-tuning (Phase 4: 56% on dev, below the untuned model's 65%).

Write-ups, in order: [phase 2 baselines](eval/results/phase2-baselines.md) ·
[phase 4 direct fine-tunes](eval/results/phase4-first-runs.md) · [R1 retrieval](eval/results/r1-retrieval.md) ·
[R2 pipeline](eval/results/r2-pipeline.md) · [R2b catalog](eval/results/r2b-catalog.md) ·
[R3 selector data](eval/results/r3-selector-data.md) · [R4 selector runs](eval/results/r4-selector-pilot.md) ·
[R5 pre-registration](eval/results/r5-preregistration.md) · [R5 test](eval/results/r5-test.md).
Recorded Modal spend from Phase 4 through R5: about $5.30 (Phase 4 $1.70, R2–R2b $0.30, R4 $2.95, R5 $0.35).

Reproduce the R5 table from the committed predictions (no model calls):

```bash
python -m eval.r5_report
```

## Evaluation

```bash
python -m eval.build_sets draft     # specs → drafts + review sheet (eval/drafts/README.md)
python -m eval.build_sets freeze    # after review → eval/sets/phrases-{dev,test}.jsonl + MANIFEST
python -m eval.run --backend v1 --set dev                      # production Modal endpoint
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

## Layout

| Path | Contents |
| --- | --- |
| `common/schema.py` | Output contract (`Prediction`, `Item`), schema and prompt versions, JSON schema for constrained decoding |
| `common/fdc.py` | FDC loaders and label computation |
| `data/` | Download, food table (`foods.py`) and example generator (`make_examples.py`); `raw/` and `build/` are gitignored |
| `pipeline/` | Retrieve (`retrieve.py`, hybrid BM25 + bge-small), select prompts (`prompts.py`), compute (`compute.py`, `quantity.py`), catalog and preference policy |
| `eval/` | Frozen sets (`sets/`, hashes in `MANIFEST`), harness, scorers, pipeline runner (`pipeline_run.py`), R5 report |
| `train/` | Modal LoRA SFT (`sft_modal.py`) and one config per run (`configs/`) |
| `serve/` | vLLM batch inference on Modal (`bakeoff_modal.py`) |
| `tests/` | Unit tests with tiny FDC fixtures |
